import { expect, it } from 'vitest'
import { releaseVersion } from './release-version.mjs'

it('takes the version from the tag, whatever the case of the v', () => {
  expect(releaseVersion('refs/tags/v0.2.0', '5', [])).toEqual({ version: '0.2.0', prerelease: false })
  expect(releaseVersion('refs/tags/V0.2.0', '5', []).version).toBe('0.2.0')
})

it('marks a suffixed version as a prerelease', () => {
  expect(releaseVersion('refs/tags/v0.2.0-rc.1', '5', [])).toEqual({
    version: '0.2.0-rc.1',
    prerelease: true
  })
})

it('refuses a tag that is not a version', () => {
  for (const tag of ['v2', 'v1.2', 'v01.2.3', 'version', 'v1.2.3-']) {
    expect(() => releaseVersion(`refs/tags/${tag}`, '5', [])).toThrow('not a release tag')
  }
})

it('puts a build of main between the last release and the next', () => {
  const tags = ['V0.1.1', 'latest', 'v0.10.0', 'v0.9.3', 'v0.11.0-rc.1', '']
  expect(releaseVersion('refs/heads/main', '57', tags).version).toBe('0.10.1-main.57')
  expect(releaseVersion('refs/heads/main', '57', []).version).toBe('0.0.1-main.57')
})
