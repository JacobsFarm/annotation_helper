/**
 * Build the Python runtime that ships inside the app, for Windows or for macOS.
 *
 * The app must work on a machine with no Python at all, so a real interpreter travels
 * with it. Two decisions are worth knowing:
 *
 *  - On Windows the *embeddable* distribution is used, and its `python3xx._pth` file is deleted.
 *    That file is what makes the embeddable build special: while it is present Python
 *    ignores `PYTHONPATH` entirely and never adds `site-packages`. Deleting it turns the
 *    zip back into an ordinary interpreter, which is exactly what the sidecar needs -
 *    `python-service.ts` points `PYTHONPATH` at the backend and at the package
 *    directory, and neither would be seen otherwise.
 *
 *  - No packages are installed here. The app downloads ultralytics and torch itself, the
 *    first time they are needed (`package-service.ts`), so the installer stays small.
 *
 * Usage:
 *   node scripts/prepare-python.mjs
 */

import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const frontend = resolve(here, '..')
const config = JSON.parse(readFileSync(join(frontend, 'python-runtime.json'), 'utf-8'))

const args = process.argv.slice(2)
const flag = (name) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? (args[index + 1] ?? '') : null
}

const outRoot = resolve(frontend, flag('out') ?? 'runtime')

const pythonDir = join(outRoot, 'python')
const uvDir = join(outRoot, 'uv')
const windows = process.platform === 'win32'
const pythonExe = join(pythonDir, windows ? 'python.exe' : 'bin/python3')
const uvExe = join(uvDir, windows ? 'uv.exe' : 'uv')

if (!windows && process.platform !== 'darwin') {
  console.error('prepare-python: only Windows and macOS builds carry a runtime.')
  process.exit(1)
}

await main()

async function main() {
  mkdirSync(outRoot, { recursive: true })

  if (windows) {
    await ensurePython()
    await ensureUv()
  } else {
    // macOS has no embeddable zip; uv fetches a relocatable build.
    await ensureUv()
    ensureMacPython()
  }

  console.log(`\nprepare-python: runtime ready in ${outRoot}`)
}

async function ensurePython() {
  if (existsSync(pythonExe)) {
    console.log(`prepare-python: reusing the interpreter in ${pythonDir}`)
    return
  }

  const version = config.python
  const url = `https://www.python.org/ftp/python/${version}/python-${version}-embed-amd64.zip`
  const zip = join(outRoot, 'python-embed.zip')

  console.log(`prepare-python: downloading Python ${version}`)
  await download(url, zip)

  mkdirSync(pythonDir, { recursive: true })
  extract(zip, pythonDir)
  rmSync(zip)

  // The point of the whole exercise: without this, PYTHONPATH is ignored.
  for (const entry of await readdir(pythonDir)) {
    if (entry.endsWith('._pth')) {
      await rm(join(pythonDir, entry))
      console.log(`prepare-python: removed ${entry} so PYTHONPATH is honoured`)
    }
  }

  // A marker the app can read without shelling out to the interpreter.
  writeFileSync(join(pythonDir, 'VERSION'), `${version}\n`, 'utf-8')
}

function ensureMacPython() {
  if (existsSync(pythonExe)) {
    console.log(`prepare-python: reusing the interpreter in ${pythonDir}`)
    return
  }

  const staging = join(outRoot, 'python-staging')
  const result = spawnSync(uvExe, ['python', 'install', config.python, '--install-dir', staging], {
    stdio: 'inherit'
  })
  const found = result.status === 0 && readdirSync(staging).find((name) => name.startsWith('cpython-'))
  if (!found) {
    console.error('prepare-python: uv could not install Python')
    process.exit(1)
  }
  renameSync(realpathSync(join(staging, found)), pythonDir)
  rmSync(staging, { recursive: true, force: true })
}

async function ensureUv() {
  if (existsSync(uvExe)) {
    console.log(`prepare-python: reusing uv in ${uvDir}`)
    return
  }

  const tag = config.uv === 'latest' ? 'latest/download' : `download/${config.uv}`
  const asset = windows ? 'uv-x86_64-pc-windows-msvc.zip' : 'uv-aarch64-apple-darwin.tar.gz'
  const url = `https://github.com/astral-sh/uv/releases/${tag}/${asset}`
  const zip = join(outRoot, asset)

  console.log('prepare-python: downloading uv')
  await download(url, zip)

  mkdirSync(uvDir, { recursive: true })
  // The Mac archive holds a folder; the zip does not.
  extract(zip, uvDir, windows ? [] : ['--strip-components=1'])
  rmSync(zip)
}

async function download(url, target) {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) {
    console.error(`prepare-python: ${response.status} ${response.statusText} for ${url}`)
    process.exit(1)
  }
  writeFileSync(target, Buffer.from(await response.arrayBuffer()))
}

/**
 * bsdtar ships with Windows 10 and later and with macOS, and reads zip. Named by its full
 * path on Windows: a Git Bash `tar` earlier on PATH reads `F:` as a remote host.
 */
function extract(zip, target, options = []) {
  const tar = windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  const result = spawnSync(tar, ['-xf', zip, '-C', target, ...options], { stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`prepare-python: could not extract ${zip}`)
    process.exit(result.status ?? 1)
  }
}
