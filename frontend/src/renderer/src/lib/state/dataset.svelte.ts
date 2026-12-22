/**
 * The image list and where we are in it.
 *
 * The list is sorted once, in the main process, so "next image" means the same thing on
 * every machine and after every rescan.
 */

import type { DatasetEntry, DatasetSummary } from '@shared/ipc'
import { kindFromCounts } from '@shared/shapes'
import { api, safeCall } from '../api'

/**
 * `boxes` and `polygons` are not two more ways to say "done": they are the two halves
 * of the work that train different things, and an image can only be in one of them.
 */
export type DatasetFilter = 'all' | 'todo' | 'done' | 'boxes' | 'polygons'

const EMPTY: DatasetSummary = {
  total: 0,
  pending: 0,
  labelled: 0,
  backgrounds: 0,
  shapes: 0,
  boxImages: 0,
  polygonImages: 0,
  mixedImages: 0
}

let entries = $state<DatasetEntry[]>([])
let summary = $state<DatasetSummary>({ ...EMPTY })
/** By name, not by position: the list is filtered and re-sorted around it. */
let openFile = $state<string | null>(null)
let filter = $state<DatasetFilter>('all')
let query = $state('')
let loading = $state(false)

export function allEntries(): DatasetEntry[] {
  return entries
}

export function datasetSummary(): DatasetSummary {
  return summary
}

export function isLoading(): boolean {
  return loading
}

export function datasetFilter(): DatasetFilter {
  return filter
}

export function setFilter(next: DatasetFilter): void {
  filter = next
}

export function searchQuery(): string {
  return query
}

export function setSearchQuery(next: string): void {
  query = next
}

/** The list the sidebar shows. Derived once: every row and every button reads it. */
const visible = $derived.by(() => {
  const needle = query.trim().toLowerCase()
  return entries.filter((entry) => {
    if (filter === 'todo' && entry.labelled) return false
    if (filter === 'done' && !entry.labelled) return false
    // Mixed shows under both: it holds boxes and polygons, and that is the point.
    if (filter === 'boxes' && entry.boxCount === 0) return false
    if (filter === 'polygons' && entry.polygonCount === 0) return false
    return needle === '' || entry.file.toLowerCase().includes(needle)
  })
})

const position = $derived(visible.findIndex((entry) => entry.file === openFile))
const opened = $derived(entries.find((entry) => entry.file === openFile) ?? null)

/** Navigation always walks this, never the raw list. */
export function visibleEntries(): DatasetEntry[] {
  return visible
}

/** Where the open image is in the visible list, or -1 when the filter hides it. */
export function currentIndex(): number {
  return position
}

/**
 * The open image. It stays open when the filter or the search hides its row: typing in
 * a search box should not swap the image, and the work on it, from under you.
 */
export function currentEntry(): DatasetEntry | null {
  return opened
}

export function total(): number {
  return visible.length
}

export function goToFile(file: string): void {
  if (entries.some((entry) => entry.file === file)) openFile = file
}

/**
 * The neighbour in the visible list. From a hidden image - one you just saved while
 * looking at "to do", say - that is the first visible one after or before its place in
 * the full list, so saving and moving on never skips an image.
 */
function neighbour(delta: number): DatasetEntry | null {
  if (position >= 0) return visible[position + delta] ?? null
  const from = entries.findIndex((entry) => entry.file === openFile)
  const shown = new Set(visible)
  for (let i = from + Math.sign(delta); i >= 0 && i < entries.length; i += Math.sign(delta)) {
    if (shown.has(entries[i]!)) return entries[i]!
  }
  return null
}

export function canStep(delta: number): boolean {
  return neighbour(delta) !== null
}

export function step(delta: number): void {
  const next = neighbour(delta)
  if (next) openFile = next.file
}

export async function loadDataset(root: string): Promise<void> {
  loading = true
  const result = await safeCall(() => api.dataset.list(root))
  loading = false
  if (!result) return

  entries = result.entries
  summary = result.summary
  if (!opened) openFile = (visible[0] ?? entries[0])?.file ?? null
}

/**
 * Update one row after a save, without a full rescan.
 *
 * Rescanning a large project on every save would make annotating unusable, and the facts
 * that can change here are exactly these. `moved` carries the image's new home: saving
 * is what promotes it out of the inbox, and the `ah-img://` URL of the old location
 * stops resolving the moment it does.
 */
export function markEntry(
  file: string,
  counts: { boxes: number; polygons: number },
  moved?: Pick<DatasetEntry, 'file' | 'area' | 'url'>
): void {
  const kind = kindFromCounts(counts.boxes, counts.polygons, true)
  entries = entries.map((entry) =>
    entry.file === file
      ? {
          ...entry,
          ...moved,
          labelled: true,
          shapeCount: counts.boxes + counts.polygons,
          boxCount: counts.boxes,
          polygonCount: counts.polygons,
          kind
        }
      : entry
  )
  if (moved && openFile === file) openFile = moved.file
  summary = summarise()
}

function summarise(): DatasetSummary {
  return {
    total: entries.length,
    pending: entries.filter((e) => e.area === 'input').length,
    labelled: entries.filter((e) => e.labelled).length,
    backgrounds: entries.filter((e) => e.kind === 'background').length,
    shapes: entries.reduce((sum, e) => sum + e.shapeCount, 0),
    boxImages: entries.filter((e) => e.kind === 'box').length,
    polygonImages: entries.filter((e) => e.kind === 'polygon').length,
    mixedImages: entries.filter((e) => e.kind === 'mixed').length
  }
}

export function removeEntry(file: string): void {
  const next = openFile === file ? (neighbour(1) ?? neighbour(-1)) : opened
  entries = entries.filter((e) => e.file !== file)
  summary = summarise()
  openFile = next?.file ?? null
}

export function resetDataset(): void {
  entries = []
  summary = { ...EMPTY }
  openFile = null
  filter = 'all'
  query = ''
}
