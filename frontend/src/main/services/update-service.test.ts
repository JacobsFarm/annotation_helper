import { describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '@shared/ipc'
import { createUpdateService, type UpdateEngine, type UpdateMode } from './update-service'

function setup(engine: Partial<UpdateEngine> = {}, mode: UpdateMode = 'install') {
  const seen: UpdateStatus[] = []
  const calls: string[] = []
  let blocked: string | null = null
  const full = {
    check: vi.fn(async () => '0.2.0' as string | null),
    download: vi.fn(async () => undefined),
    install: vi.fn(() => void calls.push('install')),
    openReleasePage: vi.fn(async () => undefined),
    ...engine
  }
  const service = createUpdateService({
    mode,
    current: '0.1.0',
    engine: full,
    onChange: (status) => seen.push(status),
    blockedBy: () => blocked,
    beforeInstall: async () => void calls.push('stop')
  })
  return { service, engine: full, seen, calls, block: (code: string | null) => (blocked = code) }
}

describe('update service', () => {
  it('offers a newer version without downloading it', async () => {
    const { service, engine } = setup()
    expect(await service.check()).toMatchObject({ phase: 'available', version: '0.2.0' })
    expect(engine.download).not.toHaveBeenCalled()
  })

  it('says so when this is the newest', async () => {
    const { service } = setup({ check: async () => null })
    expect((await service.check()).phase).toBe('current')
  })

  it('reports a failed check, and keeps quiet about one nobody asked for', async () => {
    const { service } = setup({ check: () => Promise.reject(new Error('offline\nheaders')) })
    await expect(service.check()).rejects.toMatchObject({
      code: 'update_check_failed',
      detail: 'offline'
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await service.checkInBackground()
    log.mockRestore()
    expect(service.status().phase).toBe('idle')
  })

  it('downloads with progress, then waits for the restart', async () => {
    const { service, engine, seen } = setup({
      download: async (onProgress) => {
        onProgress(10.2)
        onProgress(10.9)
        onProgress(55)
      }
    })
    await service.check()
    expect((await service.download()).phase).toBe('ready')
    expect(seen.filter((s) => s.phase === 'downloading').map((s) => s.pct)).toEqual([0, 10, 55])
    expect(engine.install).not.toHaveBeenCalled()
  })

  it('can be tried again after a failed download', async () => {
    const { service } = setup({ download: () => Promise.reject(new Error('checksum')) })
    await service.check()
    await expect(service.download()).rejects.toMatchObject({ code: 'update_download_failed' })
    expect(service.status()).toMatchObject({ phase: 'available', version: '0.2.0' })
  })

  it('does not let the daily check discard a finished download', async () => {
    const { service, engine } = setup()
    await service.check()
    await service.download()
    await service.checkInBackground()
    expect(service.status().phase).toBe('ready')
    expect(engine.check).toHaveBeenCalledTimes(1)
  })

  it('refuses to restart while something is running, and stops Python first', async () => {
    const { service, calls, block } = setup()
    await service.check()
    await service.install()
    expect(calls).toEqual([]) // nothing downloaded yet

    await service.download()
    block('update_blocked_training')
    await expect(service.install()).rejects.toMatchObject({ code: 'update_blocked_training' })
    expect(calls).toEqual([])

    block(null)
    await service.install()
    expect(calls).toEqual(['stop', 'install'])
  })

  it('sends a build that cannot replace itself to the release page', async () => {
    const { service, engine } = setup({}, 'manual')
    await service.check()
    expect(await service.download()).toMatchObject({ phase: 'available', manual: true })
    expect(engine.openReleasePage).toHaveBeenCalled()
    expect(engine.download).not.toHaveBeenCalled()
  })

  it('does nothing in a development run', async () => {
    const { service, engine } = setup({}, 'unsupported')
    expect((await service.check()).phase).toBe('unsupported')
    expect(engine.check).not.toHaveBeenCalled()
  })
})
