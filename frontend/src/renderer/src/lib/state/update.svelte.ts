/**
 * The application's own updates, as the main process reports them.
 *
 * The main process owns the state; this mirrors it, asks the user before a restart, and
 * remembers which version they waved away.
 */

import type { UpdateStatus } from '@shared/ipc'
import { api, safeCall } from '../api'
import { t } from '../i18n/index.svelte'
import { hasManualEdits } from './annotations.svelte'
import { askConfirm } from './confirm.svelte'

let status = $state<UpdateStatus>({
  phase: 'unsupported',
  manual: false,
  current: '',
  version: null,
  pct: 0
})
/** "Later" hides the bar for this version until the next start. Settings still has it. */
let dismissed = $state<string | null>(null)

/** Set once a restart is agreed to, so closing the window does not ask a second time. */
let restarting = false

export function isRestarting(): boolean {
  return restarting
}

export function updateStatus(): UpdateStatus {
  return status
}

export function setUpdateStatus(next: UpdateStatus): void {
  status = next
}

export function showUpdateBar(): boolean {
  return (
    ['available', 'downloading', 'ready'].includes(status.phase) && status.version !== dismissed
  )
}

export function dismissUpdate(): void {
  dismissed = status.version
}

/** The first check can finish before the renderer listens, so ask once on start. */
export async function loadUpdateStatus(): Promise<void> {
  const next = await safeCall(() => api.update.status())
  if (next) status = next
}

export async function checkForUpdate(): Promise<void> {
  const next = await safeCall(() => api.update.check())
  if (next) status = next
  dismissed = null
}

export async function downloadUpdate(): Promise<void> {
  await safeCall(() => api.update.download())
}

export async function installUpdate(): Promise<void> {
  const agreed = await askConfirm({
    title: t('update_title'),
    message: hasManualEdits() ? t('update_confirm_unsaved') : t('update_confirm'),
    action: t('update_restart'),
    danger: hasManualEdits()
  })
  if (!agreed) return
  restarting = true
  if ((await safeCall(() => api.update.install())) === null) restarting = false
}
