/**
 * The update service wired to electron-updater and to this application.
 *
 * Which release to look at is not configured here: electron-builder writes the
 * repository from `electron-builder.yml` into the build, and electron-updater reads the
 * newest full release there. Prereleases, including the rolling "latest" build of main,
 * are never offered.
 */

import { app, shell } from 'electron'
import electronUpdater from 'electron-updater'
import { ERROR_CODES, type UpdateStatus } from '@shared/ipc'
import { isInstallingPackages } from './package-service'
import { stop } from './python-service'
import { bundledPackages } from './runtime-paths'
import { isTrainingActive } from './training-state'
import { createUpdateService, type UpdateMode, type UpdateService } from './update-service'

const RELEASE_PAGE = 'https://github.com/JacobsFarm/annotation_helper/releases/latest'
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

/**
 * Two builds can see an update but not install it. The portable exe is a single file
 * that runs from a temporary copy of itself. The CUDA build carries gigabytes of
 * packages inside its own folder, which the ordinary installer would remove.
 */
function updateMode(): UpdateMode {
  if (!app.isPackaged || process.platform !== 'win32') return 'unsupported'
  if (process.env.PORTABLE_EXECUTABLE_FILE || bundledPackages()) return 'manual'
  return 'install'
}

const listeners = new Set<(status: UpdateStatus) => void>()

export function onUpdateStatus(handler: (status: UpdateStatus) => void): () => void {
  listeners.add(handler)
  return () => listeners.delete(handler)
}

let service: UpdateService | null = null

/** Built on first use: `app.getVersion()` and the updater both want a ready app. */
export function updates(): UpdateService {
  service ??= build()
  return service
}

function build(): UpdateService {
  const mode = updateMode()

  if (mode !== 'unsupported') {
    const { autoUpdater } = electronUpdater
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    // A build of main has a prerelease version, which would switch this on by itself.
    autoUpdater.allowPrerelease = false
    autoUpdater.logger = console
    // Failures already reject the call that caused them; without a listener the
    // emitter would throw the same error a second time, uncaught.
    autoUpdater.on('error', (error) => console.error('[update]', error.message))
  }

  return createUpdateService({
    mode,
    current: app.getVersion(),
    onChange: (status) => {
      for (const listener of listeners) listener(status)
    },
    blockedBy: () => {
      if (isTrainingActive()) return ERROR_CODES.updateBlockedTraining
      if (isInstallingPackages()) return ERROR_CODES.packagesBusy
      return null
    },
    // The sidecar runs on the bundled interpreter, and Windows will not replace an exe
    // or DLL that is still in use.
    beforeInstall: stop,
    engine: {
      async check() {
        const result = await electronUpdater.autoUpdater.checkForUpdates()
        return result?.isUpdateAvailable ? result.updateInfo.version : null
      },
      async download(onProgress) {
        const { autoUpdater } = electronUpdater
        const report = ({ percent }: { percent: number }): void => onProgress(percent)
        autoUpdater.on('download-progress', report)
        try {
          await autoUpdater.downloadUpdate()
        } finally {
          autoUpdater.off('download-progress', report)
        }
      },
      // Silent, because the user has just agreed and the installer would only ask the
      // same questions as the first time; and straight back into the app.
      install: () => electronUpdater.autoUpdater.quitAndInstall(true, true),
      openReleasePage: () => shell.openExternal(RELEASE_PAGE)
    }
  })
}

/** Look now, and once a day for as long as the app stays open. */
export function startUpdateChecks(): void {
  if (updates().status().phase === 'unsupported') return
  void updates().checkInBackground()
  setInterval(() => void updates().checkInBackground(), CHECK_INTERVAL_MS)
}
