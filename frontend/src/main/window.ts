import { BrowserWindow, dialog, shell } from 'electron'
import { join } from 'node:path'
import { cachedLocale } from './services/settings-service'

/** Two sentences the renderer's catalogue cannot supply: it is the one being closed. */
const CLOSE_QUESTION = {
  nl: {
    message: 'Sluiten zonder op te slaan?',
    detail: 'De geopende afbeelding heeft wijzigingen die nog niet zijn opgeslagen.',
    stay: 'Annuleren',
    close: 'Sluiten zonder opslaan'
  },
  en: {
    message: 'Close without saving?',
    detail: 'The open image has changes that have not been saved.',
    stay: 'Cancel',
    close: 'Close without saving'
  }
} as const

export function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#101511',
    autoHideMenuBar: true,
    title: 'Annotation Helper',
    webPreferences: {
      // The preload is built as CJS precisely so this can stay true.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, '../preload/index.cjs')
    }
  })

  // Show only once the first frame is painted, so there is no white flash.
  window.once('ready-to-show', () => window.show())

  // A link to the outside world opens in the user's browser, never in the app shell.
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  // The renderer objects to closing while there are hand-made edits that were not saved.
  // Electron would then simply not close, without a word, so the question is asked here.
  window.webContents.on('will-prevent-unload', (event) => {
    const text = CLOSE_QUESTION[cachedLocale()]
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      title: 'Annotation Helper',
      message: text.message,
      detail: text.detail,
      buttons: [text.stay, text.close],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (choice === 1) event.preventDefault() // ignore the objection, and close
  })

  const devServer = process.env['ELECTRON_RENDERER_URL']
  if (devServer) {
    void window.loadURL(devServer)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}
