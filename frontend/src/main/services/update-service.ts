/**
 * Updating the application, as a small state machine.
 *
 * Nothing is downloaded, installed or restarted without a click: a check only ever says
 * that a newer version exists, the download waits for the user, and so does the restart.
 * A failure at any step leaves the running version exactly as it was.
 *
 * Free of an import from `electron`, so the rules can be tested without an app around
 * them. `updater.ts` supplies the real engine.
 */

import { ERROR_CODES, type UpdateStatus } from '@shared/ipc'
import { ServiceError } from './errors'

/** What this build can do with an update, decided once at startup. */
export type UpdateMode =
  | 'install' // the installed app: download and restart into the new version
  | 'manual' // it can see a new version, but the user fetches it from the release page
  | 'unsupported' // a development run: there is nothing to update

export interface UpdateEngine {
  /** The newer version on offer, or null when this is the newest. */
  check(): Promise<string | null>
  /** Resolves once the file is complete and its checksum matches the release. */
  download(onProgress: (pct: number) => void): Promise<void>
  /** Quits the app and starts it again as the new version. */
  install(): void
  openReleasePage(): Promise<void>
}

export interface UpdateOptions {
  mode: UpdateMode
  current: string
  engine: UpdateEngine
  onChange: (status: UpdateStatus) => void
  /** An error code while something is running that a restart would destroy. */
  blockedBy: () => string | null
  /** Releases the files the installer has to replace. */
  beforeInstall: () => Promise<void>
}

export interface UpdateService {
  status(): UpdateStatus
  check(): Promise<UpdateStatus>
  checkInBackground(): Promise<void>
  download(): Promise<UpdateStatus>
  install(): Promise<void>
}

export function createUpdateService(options: UpdateOptions): UpdateService {
  const { mode, engine, onChange } = options

  let status: UpdateStatus = {
    phase: mode === 'unsupported' ? 'unsupported' : 'idle',
    manual: mode === 'manual',
    current: options.current,
    version: null,
    pct: 0
  }

  function set(patch: Partial<UpdateStatus>): void {
    status = { ...status, ...patch }
    onChange(status)
  }

  async function check(): Promise<UpdateStatus> {
    // Past "available" there is already a version in hand; checking again would only
    // throw a running or finished download away.
    if (!['idle', 'current', 'available'].includes(status.phase)) return status

    const before = status
    set({ phase: 'checking' })
    try {
      const version = await engine.check()
      set(version ? { phase: 'available', version } : { phase: 'current', version: null })
    } catch (error) {
      set(before)
      throw failure(ERROR_CODES.updateCheckFailed, error)
    }
    return status
  }

  return {
    status: () => status,
    check,

    /** Being offline is not news: a check nobody asked for fails into the log only. */
    async checkInBackground() {
      await check().catch((error) => console.error('[update] check failed', error))
    },

    async download() {
      if (status.phase !== 'available') return status
      if (mode === 'manual') {
        await engine.openReleasePage()
        return status
      }

      set({ phase: 'downloading', pct: 0 })
      try {
        await engine.download((pct) => {
          const whole = Math.floor(pct)
          if (status.phase === 'downloading' && whole !== status.pct) set({ pct: whole })
        })
        set({ phase: 'ready', pct: 100 })
      } catch (error) {
        set({ phase: 'available', pct: 0 })
        throw failure(ERROR_CODES.updateDownloadFailed, error)
      }
      return status
    },

    async install() {
      if (status.phase !== 'ready') return
      const blocked = options.blockedBy()
      if (blocked) throw new ServiceError(blocked, 'the app is busy')
      await options.beforeInstall()
      engine.install()
    }
  }
}

function failure(code: string, error: unknown): ServiceError {
  const message = error instanceof Error ? error.message : String(error)
  // electron-updater appends whole HTTP responses; the first line is what says why.
  return new ServiceError(code, 'update failed', message.split('\n')[0]?.slice(0, 200))
}
