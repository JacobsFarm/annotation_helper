/**
 * Pin the AI packages the app downloads: one lock per variant, with hashes, in
 * `python-locks/`. Run it to move to newer versions and commit what it writes; installed
 * apps download a set again only when its lock changed.
 *
 *   npm run python:lock      (needs uv on PATH, or `npm run python:runtime` first)
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const config = JSON.parse(readFileSync(join(frontend, 'python-runtime.json'), 'utf-8'))
const bundled = join(frontend, 'runtime', 'uv', process.platform === 'win32' ? 'uv.exe' : 'uv')
const uv = existsSync(bundled) ? bundled : 'uv'

mkdirSync(join(frontend, 'python-locks'), { recursive: true })

for (const [name, variant] of Object.entries(config.variants)) {
  const platform = variant.platform ?? 'x86_64-pc-windows-msvc'
  // The CUDA variants are named after their PyTorch index. The other Windows variants
  // use the CPU one, and PyPI's own Mac wheels already include Metal (MPS).
  const backend = name.startsWith('cu') ? name : name === 'mac' ? null : 'cpu'
  const result = spawnSync(
    uv,
    [
      'pip',
      'compile',
      '-',
      '--upgrade',
      '--python-version',
      config.python,
      '--python-platform',
      platform,
      ...(backend ? ['--torch-backend', backend] : []),
      '--generate-hashes',
      '--no-header',
      '--no-annotate',
      '--output-file',
      `python-locks/${name}.txt`
    ],
    {
      cwd: frontend,
      // Current torch needs macOS 14; uv would otherwise pin one old enough for 13.
      env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: '14.0' },
      input: [...config.packages, ...(variant.packages ?? [])].join('\n'),
      stdio: ['pipe', 'ignore', 'inherit']
    }
  )
  if (result.status !== 0) process.exit(result.status ?? 1)
  console.log(`lock-python: wrote python-locks/${name}.txt`)
}
