/**
 * Where the bundled interpreter, uv and the AI packages live.
 *
 * Its own module because both the sidecar and the package installer need these paths,
 * and importing either from the other would tie the engine to the installer.
 *
 * The build carries no AI packages. They are downloaded into `userData`, the only place
 * guaranteed to be writable - the portable build unpacks itself into `%TEMP%` on every
 * launch - and one that updates and reinstalls leave alone. Each set gets a directory
 * named after its lock file, so an app update reuses it until the pinned versions change.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { Backend } from './gpu'

/** `resources` when packaged, `frontend/` while developing. */
function resourcesRoot(): string {
  return app.isPackaged ? process.resourcesPath : app.getAppPath()
}

function orNull(path: string): string | null {
  return existsSync(path) ? path : null
}

/** The interpreter that ships with the app, if this build has one. */
export function bundledPython(): string | null {
  const executable = process.platform === 'win32' ? ['python.exe'] : ['bin', 'python3']
  return orNull(join(resourcesRoot(), 'runtime', 'python', ...executable))
}

export function bundledUv(): string | null {
  const executable = process.platform === 'win32' ? 'uv.exe' : 'uv'
  return orNull(join(resourcesRoot(), 'runtime', 'uv', executable))
}

/** Every package of one variant, pinned by version and hash. See `scripts/lock-python.mjs`. */
export function lockFile(backend: Backend): string {
  return join(resourcesRoot(), 'python-locks', `${backend}.txt`)
}

export function packagesRoot(): string {
  return join(app.getPath('userData'), 'python-packages')
}

export function packagesDir(backend: Backend): string {
  // Line endings differ between a Windows checkout and any other; the pins do not.
  const lock = readFileSync(lockFile(backend), 'utf-8').replace(/\r\n/g, '\n')
  const id = createHash('sha256').update(lock).digest('hex').slice(0, 12)
  return join(packagesRoot(), `${backend}-${id}`)
}

/** Written only after an install has passed its check, naming the variant it was. */
export function readyMarker(): string {
  return join(packagesRoot(), 'ready.json')
}

/** The installed packages that belong to this version of the app, if there are any. */
export function activePackages(): string | null {
  try {
    const { backend } = JSON.parse(readFileSync(readyMarker(), 'utf-8')) as { backend: Backend }
    return orNull(packagesDir(backend))
  } catch {
    return null
  }
}

/**
 * Keeps the bundled interpreter to itself. On Windows it is the embeddable build without
 * its `._pth`, so it would otherwise take the standard library from whichever Python of
 * the same version the registry names - Anaconda's, say, whose `_ctypes` then fails to
 * load and takes torch with it.
 */
export function isolation(executable: string): NodeJS.ProcessEnv {
  return {
    PYTHONNOUSERSITE: '1',
    ...(process.platform === 'win32' ? { PYTHONHOME: dirname(executable) } : {}),
    // ultralytics would otherwise pip install what it thinks is missing, and does not
    // recognise onnxruntime-windowsml as onnxruntime.
    YOLO_AUTOINSTALL: 'false',
    ULTRALYTICS_SKIP_REQUIREMENTS_CHECKS: '1'
  }
}
