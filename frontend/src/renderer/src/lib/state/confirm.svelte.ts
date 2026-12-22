/**
 * "Are you sure?", as a promise.
 *
 * In the app rather than through `window.confirm`: that one ignores the theme and the
 * language of the app, and on Windows Electron can leave the keyboard dead after it.
 */

export interface ConfirmRequest {
  title: string
  message: string
  /** What the button does, as a verb. "OK" says nothing about what is about to happen. */
  action: string
  danger?: boolean
}

let request = $state<ConfirmRequest | null>(null)
let settle: ((answer: boolean) => void) | null = null

export function confirmRequest(): ConfirmRequest | null {
  return request
}

/** True while the question is open, so screen-wide shortcuts know to stay out of it. */
export function isConfirming(): boolean {
  return request !== null
}

export function askConfirm(next: ConfirmRequest): Promise<boolean> {
  settle?.(false) // a second question replaces the first, which then counts as "no"
  request = next
  return new Promise((resolve) => (settle = resolve))
}

export function answerConfirm(answer: boolean): void {
  const resolve = settle
  settle = null
  request = null
  resolve?.(answer)
}
