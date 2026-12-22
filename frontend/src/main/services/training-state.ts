/**
 * Whether a training run is going, as far as the main process knows.
 *
 * Training is a process of its own that outlives the sidecar, so an update has to ask
 * before it replaces the interpreter underneath it.
 */

import { onSidecarEvent } from './python-service'

const active = new Set<string>()
/** A run can fail before the reply to `train.start` has been handled. */
const finished = new Set<string>()

onSidecarEvent((event) => {
  if (event.event !== 'train_done') return
  const runId = String(event.runId ?? '')
  finished.add(runId)
  active.delete(runId)
})

export function trainingStarted(runId: string): void {
  if (!finished.has(runId)) active.add(runId)
}

export function isTrainingActive(): boolean {
  return active.size > 0
}
