/**
 * Toasts.
 *
 * Every failed call raises one, which is what makes `safeCall` safe: no error can be
 * silently swallowed. The predecessor's bare `except: pass` around file moves is the
 * failure mode this exists to prevent.
 */

export type ToastKind = 'info' | 'success' | 'error'

export interface Toast {
  id: number
  kind: ToastKind
  message: string
  detail?: string
  action?: ToastAction
}

/** One thing to do about it, such as taking it back. */
export interface ToastAction {
  label: string
  run: () => void
}

const DURATION: Record<ToastKind, number> = { info: 3500, success: 3000, error: 9000 }

let items = $state<Toast[]>([])
let nextId = 1

export function toasts(): Toast[] {
  return items
}

/** With something to click it stays long enough to be read, decided on and reached. */
const ACTION_DURATION = 7000

/** The same message again replaces the one on screen: ten saves are not ten toasts. */
export function pushToast(
  kind: ToastKind,
  message: string,
  detail?: string,
  action?: ToastAction
): number {
  const id = nextId++
  const others = items.filter((item) => item.kind !== kind || item.message !== message)
  items = [...others, { id, kind, message, detail, action }]
  setTimeout(() => dismissToast(id), action ? ACTION_DURATION : DURATION[kind])
  return id
}

export function dismissToast(id: number): void {
  items = items.filter((t) => t.id !== id)
}
