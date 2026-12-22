/**
 * The version a CI build carries, from the Git tag rather than from package.json, so
 * pushing a tag is all there is to a release.
 *
 *   v0.2.0        ->  0.2.0         offered to every installed app
 *   v0.2.0-rc.1   ->  0.2.0-rc.1    a prerelease, offered to nobody
 *   main, run 57  ->  0.2.1-main.57 newer than the last release, older than the next,
 *                                   so an installed main build still gets that one
 */

import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const NUMBER = '(?:0|[1-9]\\d*)'
const TAG = new RegExp(`^v(${NUMBER}\\.${NUMBER}\\.${NUMBER})(-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`, 'i')

export function releaseVersion(ref, run, tags) {
  if (ref.startsWith('refs/tags/')) {
    const tag = ref.slice('refs/tags/'.length)
    const match = TAG.exec(tag)
    if (!match) throw new Error(`"${tag}" is not a release tag. Use v1.2.3, or v1.2.3-rc.1.`)
    return { version: match[1] + (match[2] ?? ''), prerelease: match[2] !== undefined }
  }

  const released = tags
    .map((tag) => TAG.exec(tag.trim()))
    .filter((match) => match && !match[2])
    .map((match) => match[1].split('.').map(Number))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
  const [major, minor, patch] = released.at(-1) ?? [0, 0, 0]
  return { version: `${major}.${minor}.${patch + 1}-main.${run}`, prerelease: true }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tags = execFileSync('git', ['tag'], { encoding: 'utf-8' }).split('\n')
  const result = releaseVersion(process.env.GITHUB_REF, process.env.GITHUB_RUN_NUMBER, tags)
  console.log(result)
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `version=${result.version}\nprerelease=${result.prerelease}\n`
  )
}
