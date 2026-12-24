/**
 * Install pinned package sets exactly as the app does, and import them. CI runs this for a
 * release, so a set that does not install is found before someone downloads it. There is
 * no GPU on a runner, so this says nothing about acceleration.
 *
 *   node scripts/check-locks.mjs cu130 directml      (after `npm run python:runtime`)
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const windows = process.platform === 'win32'
const home = join(frontend, 'runtime', 'python')
const python = join(home, windows ? 'python.exe' : 'bin/python3')
const uv = join(frontend, 'runtime', 'uv', windows ? 'uv.exe' : 'uv')

function run(command, args, env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

for (const name of process.argv.slice(2)) {
  const dir = mkdtempSync(join(tmpdir(), `packages-${name}-`))
  const backend = name.startsWith('cu') ? name : name === 'mac' ? null : 'cpu'
  run(uv, [
    'pip', 'install', '--no-config', '--python', python, '--target', dir,
    ...(backend ? ['--torch-backend', backend] : []),
    '--require-hashes', '-r', join(frontend, 'python-locks', `${name}.txt`)
  ])
  const extra = name === 'directml' ? ', onnxruntime, onnx' : ''
  run(python, ['-c', `import torch, ultralytics, PIL${extra}; print(torch.__version__)`], {
    PYTHONPATH: dir,
    PYTHONNOUSERSITE: '1',
    ...(windows ? { PYTHONHOME: home } : {})
  })
  rmSync(dir, { recursive: true, force: true })
}
