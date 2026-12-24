/**
 * Downloading the AI packages from inside the app.
 *
 * ultralytics and a CUDA torch are about 1.8 GB of wheels - larger than the rest of the
 * application by an order of magnitude - so no build ships them. They are fetched here,
 * the first time something needs them: the variant that fits this machine, with every
 * package pinned by version and hash, and marked ready only once it has been seen to work.
 *
 * Rules this module keeps, all learned from the sidecar next door:
 *
 *  - Events are emitted to listeners, never broadcast from here. `main/index.ts` owns
 *    the translation to renderer events, which keeps this module free of an import from
 *    `ipc/` and therefore free of the cycle that would come with it.
 *  - The sidecar is stopped first. Windows refuses to overwrite a DLL that a running
 *    process has mapped, and a half-replaced torch is worse than no torch.
 *  - Progress is uv's own output, relayed verbatim. A fabricated percentage over a
 *    download this long is a lie the user would eventually catch.
 *  - A GPU that does not work is a failed install, never a silent fall back to the CPU.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import { ERROR_CODES, type Compute, type PackageStatus } from '@shared/ipc'
import { ServiceError } from './errors'
import {
  cudaBackend,
  hasDirectMlGpu,
  parseNvidiaSmi,
  torchBackend,
  type Backend,
  type NvidiaGpu
} from './gpu'
import { getStatus, probe, stop } from './python-service'
import {
  bundledPython,
  bundledUv,
  isolation,
  lockFile,
  packagesDir,
  packagesRoot,
  readyMarker
} from './runtime-paths'

export type PackageEvent = { line: string } | { done: true; ok: boolean; detail?: string }

const listeners = new Set<(event: PackageEvent) => void>()

let installing = false
let cancelled = false
let running: ChildProcess | null = null

export function onPackageEvent(handler: (event: PackageEvent) => void): () => void {
  listeners.add(handler)
  return () => listeners.delete(handler)
}

export function isInstallingPackages(): boolean {
  return installing
}

function emit(event: PackageEvent): void {
  for (const listener of listeners) listener(event)
}

/**
 * The NVIDIA card, if a driver answers for one.
 *
 * `nvidia-smi` ships with the driver, so it answers on a machine with a usable GPU and
 * is absent on one without - which is a better question than "is there an NVIDIA card",
 * because a card with no driver cannot run CUDA either.
 */
function nvidiaGpu(): NvidiaGpu | null {
  try {
    const result = spawnSync(
      'nvidia-smi',
      ['--query-gpu=compute_cap,driver_version', '--format=csv,noheader,nounits'],
      { windowsHide: true, timeout: 5000, encoding: 'utf-8' }
    )
    return result.status === 0 ? parseNvidiaSmi(result.stdout) : null
  } catch {
    return null
  }
}

/** Whether Windows has a GPU that is not NVIDIA's but that DirectML can drive. */
async function directMlGpu(): Promise<boolean> {
  try {
    const info = (await app.getGPUInfo('basic')) as { gpuDevice?: { vendorId: number }[] }
    return hasDirectMlGpu((info.gpuDevice ?? []).map((device) => device.vendorId))
  } catch {
    return false
  }
}

/** What `auto` would install here, before knowing whether the driver is new enough. */
async function detect(): Promise<Exclude<Compute, 'auto'>> {
  if (process.platform === 'darwin') return 'mps'
  if (nvidiaGpu()) return 'cuda'
  return (await directMlGpu()) ? 'directml' : 'cpu'
}

async function chooseBackend(compute: Compute): Promise<Backend> {
  // A Mac has one set: its torch uses the GPU when there is one and the CPU otherwise.
  if (process.platform === 'darwin') return 'mac'
  const wanted = compute === 'auto' ? await detect() : compute
  if (wanted === 'directml' || wanted === 'cpu') return wanted

  const gpu = nvidiaGpu()
  if (!gpu) throw new ServiceError(ERROR_CODES.gpuMissing, 'no NVIDIA GPU answered')
  const backend = cudaBackend(gpu)
  if (!backend) {
    throw new ServiceError(ERROR_CODES.gpuDriver, 'the NVIDIA driver is too old')
  }
  return backend
}

export async function packageStatus(): Promise<PackageStatus> {
  const bundled = bundledPython()
  const { executable } = getStatus()
  return {
    installed: getStatus().capabilities?.predict === true,
    installing,
    suggested: await detect(),
    target: packagesRoot(),
    // An interpreter of the user's own choosing would not see a download.
    installable:
      bundled !== null &&
      bundledUv() !== null &&
      (!executable || executable.toLowerCase() === bundled.toLowerCase())
  }
}

/** Download, check and activate the packages. Resolves when all of that is done. */
export async function installPackages(compute: Compute): Promise<PackageStatus> {
  if (installing) throw new ServiceError(ERROR_CODES.packagesBusy, 'an install is already running')

  const uv = bundledUv()
  const python = bundledPython()
  if (!uv || !python) {
    throw new ServiceError(
      ERROR_CODES.packagesUnavailable,
      'no bundled uv or interpreter to install with'
    )
  }

  installing = true
  cancelled = false
  let failure: string | null
  try {
    failure = await install(uv, python, await chooseBackend(compute))
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
    if (error instanceof ServiceError) {
      emit({ done: true, ok: false, detail: failure })
      throw error
    }
  } finally {
    installing = false
  }

  // Start the engine again, so it picks up what was just installed.
  await stop()
  await probe()

  if (failure) {
    emit({ done: true, ok: false, detail: failure })
    throw new ServiceError(ERROR_CODES.packagesFailed, 'the install failed', failure)
  }

  emit({ done: true, ok: true })
  return packageStatus()
}

async function install(uv: string, python: string, backend: Backend): Promise<string | null> {
  const dir = packagesDir(backend)

  // Windows will not let uv replace a DLL the sidecar has loaded. Without the marker a
  // sidecar started in the meantime leaves the directory alone.
  await rm(readyMarker(), { force: true })
  await stop()
  await mkdir(dir, { recursive: true })

  emit({ line: `${backend} install into ${dir}` })

  const index = torchBackend(backend)
  const failure = await run(uv, [
    'pip',
    'install',
    '--no-config',
    '--python',
    python,
    '--target',
    dir,
    ...(index ? ['--torch-backend', index] : []),
    '--require-hashes',
    '-r',
    lockFile(backend)
  ])
  if (failure) return failure

  emit({ line: 'checking the install' })
  const broken = await run(python, ['-c', `import torch, ultralytics, PIL${gpuCheck(backend)}`], {
    ...process.env,
    ...isolation(python),
    PYTHONPATH: dir
  })
  if (broken) return broken

  await writeFile(readyMarker(), JSON.stringify({ backend }), 'utf-8')
  await removeOtherSets(dir)
  return null
}

/** What has to hold, beyond importing, for a set to count as working. */
function gpuCheck(backend: Backend): string {
  if (backend.startsWith('cu')) {
    return '; assert torch.cuda.is_available(), "CUDA is not available"; torch.ones(1).cuda()'
  }
  if (backend === 'directml') {
    return '; import onnx, onnxruntime; assert "DmlExecutionProvider" in onnxruntime.get_available_providers(), "DirectML is not available"'
  }
  return ''
}

/** Earlier versions and variants are gigabytes nobody will import again. */
async function removeOtherSets(keep: string): Promise<void> {
  for (const name of await readdir(packagesRoot())) {
    const path = join(packagesRoot(), name)
    if (path === keep || path === readyMarker()) continue
    await rm(path, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Resolves to null on success, or a short reason on failure. Never rejects. */
function run(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    if (cancelled) return resolve('cancelled')

    let child: ChildProcess
    try {
      child = spawn(command, args, { windowsHide: true, env })
    } catch (error) {
      resolve(String(error))
      return
    }

    running = child
    let lastLine = ''

    // uv writes its progress to stderr and its results to stdout; both are interesting
    // and neither is protocol, so they are relayed the same way.
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding('utf-8')
      stream?.on('data', (chunk: string) => {
        for (const line of chunk.split(/\r?\n|\r/)) {
          const text = line.trim()
          if (!text) continue
          lastLine = text
          emit({ line: text })
        }
      })
    }

    child.on('error', (error) => resolve(error.message))
    child.on('exit', (code, signal) => {
      running = null
      if (signal || cancelled) resolve('cancelled')
      else resolve(code === 0 ? null : `${lastLine} (exit code ${code})`)
    })
  })
}

export function cancelInstall(): void {
  cancelled = true
  running?.kill()
}
