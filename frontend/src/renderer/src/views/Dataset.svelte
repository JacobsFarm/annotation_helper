<script lang="ts">
  /**
   * Dataset screen: what is in the project, what is wrong with it, and how to split it.
   *
   * The health check and the split are the Python implementation, reached over the
   * sidecar - the same code path the CLI uses, so the GUI and a terminal can never
   * disagree about what a split contains.
   */
  import type { HealthReport, ShapeSelection, SplitResult } from '@shared/ipc'
  import { api, safeCall } from '../lib/api'
  import Button from '../lib/components/Button.svelte'
  import Field from '../lib/components/Field.svelte'
  import Section from '../lib/components/Section.svelte'
  import { issueMessage, t } from '../lib/i18n/index.svelte'
  import { engineMessage, pythonStatus } from '../lib/state/ai.svelte'
  import { allEntries, datasetSummary, goToFile, loadDataset } from '../lib/state/dataset.svelte'
  import { goToView } from '../lib/state/nav.svelte'
  import { nameFor, patchProject, project } from '../lib/state/project.svelte'
  import { pushToast } from '../lib/state/toast.svelte'

  let report = $state<HealthReport | null>(null)
  let splitResult = $state<SplitResult | null>(null)
  /** Which of the two is running, so the right button says so. */
  let busy = $state<'check' | 'split' | null>(null)
  let mode = $state<'copy' | 'move' | 'lists'>('copy')
  let includeUnlabelled = $state(false)
  /**
   * Which half of the work this dataset is for. `detect` rewrites label files on the way
   * out, which `lists` mode never copies, so the two exclude each other in the form
   * rather than in an error afterwards.
   */
  let shapes = $state<ShapeSelection>('any')

  const open = $derived(project())
  const summary = $derived(datasetSummary())
  const pythonReady = $derived(pythonStatus().available)

  async function runCheck(): Promise<void> {
    if (!open) return
    busy = 'check'
    report = await safeCall(() => api.dataset.check(open.root))
    busy = null
  }

  async function runSplit(): Promise<void> {
    if (!open) return
    busy = 'split'
    splitResult = await safeCall(() =>
      api.dataset.split({ root: open.root, mode, includeUnlabelled, shapes })
    )
    busy = null
    if (splitResult) await loadDataset(open.root)
  }

  /** The inbox: images land here, and annotating moves them into `images/`. */
  async function openInbox(): Promise<void> {
    if (!open) return
    await safeCall(() => api.app.openPath(`${open.root}/${open.paths.input}`))
  }

  /**
   * Reverse the newest journalled file operation - a trash, or an image promoted out of
   * the inbox. This is the on-disk undo, which survives a restart; Ctrl+Z on the
   * annotate screen is the other one, and only covers shapes on the open image.
   */
  async function undoFileOp(): Promise<void> {
    if (!open) return
    const result = await safeCall(() => api.files.undo(open.root))
    if (!result) return
    if (result.undone) {
      pushToast('success', t('dataset_undo_done'), result.undone)
      await loadDataset(open.root)
    } else {
      pushToast('info', t('dataset_undo_empty'))
    }
  }

  async function exportConfig(): Promise<void> {
    if (!open) return
    const result = await safeCall(() => api.dataset.exportConfig(open.root))
    if (result) pushToast('success', t('dataset_export_done'), result.dataYaml)
  }

  async function setRatio(key: 'train' | 'val' | 'test' | 'seed', value: number): Promise<void> {
    if (!open) return
    await patchProject({ split: { ...open.split, [key]: value } })
  }

  const stem = (file: string): string => file.replace(/\.[^./\\]+$/, '')

  /** Images by name without extension: an issue names either the image or its label file. */
  const byStem = $derived(new Map(allEntries().map((entry) => [stem(entry.file), entry.file])))

  function openIssue(file: string): void {
    goToFile(file)
    goToView('annotate')
  }

  /** What the three numbers come down to. They are shares, so they need not add up to 1. */
  const shares = $derived.by(() => {
    const { train = 0, val = 0, test = 0 } = open?.split ?? {}
    const sum = train + val + test
    if (sum <= 0) return null
    const pct = (part: number): number => Math.round((part / sum) * 100)
    return { train: pct(train), val: pct(val), test: pct(test) }
  })

  const ISSUE_LIMIT = 200

  const errors = $derived(report?.issues.filter((i) => i.level === 'error').length ?? 0)
  const warnings = $derived(report?.issues.filter((i) => i.level === 'warning').length ?? 0)
</script>

<div class="page scroll">
  <header><h1>{t('dataset_title')}</h1></header>

  <Section title={t('dataset_summary')}>
    {#snippet actions()}
      <Button size="sm" icon="folder" onclick={openInbox}>{t('annotate_open_input')}</Button>
      <Button size="sm" icon="undo" title={t('dataset_undo_file_hint')} onclick={undoFileOp}>
        {t('dataset_undo_file')}
      </Button>
    {/snippet}

    <div class="stats">
      <div class="stat"><strong>{summary.total}</strong><span>{t('dataset_images')}</span></div>
      <div class="stat"><strong>{summary.pending}</strong><span>{t('dataset_pending')}</span></div>
      <div class="stat"><strong>{summary.labelled}</strong><span>{t('dataset_labelled')}</span></div>
      <div class="stat">
        <strong>{summary.total - summary.labelled}</strong><span>{t('dataset_unlabelled')}</span>
      </div>
      <div class="stat">
        <strong>{summary.backgrounds}</strong><span>{t('dataset_backgrounds')}</span>
      </div>
      <div class="stat"><strong>{summary.shapes}</strong><span>{t('dataset_shapes')}</span></div>
    </div>

    <h4>{t('dataset_kinds')}</h4>
    <div class="stats kinds">
      <div class="stat box">
        <strong>{summary.boxImages}</strong><span>{t('dataset_kind_box')}</span>
      </div>
      <div class="stat polygon">
        <strong>{summary.polygonImages}</strong><span>{t('dataset_kind_polygon')}</span>
      </div>
      {#if summary.mixedImages > 0}
        <div class="stat mixed">
          <strong>{summary.mixedImages}</strong><span>{t('dataset_kind_mixed')}</span>
        </div>
      {/if}
    </div>
    <p class="muted note">{t('dataset_kind_hint')}</p>
  </Section>

  <Section title={t('dataset_health')}>
    {#snippet actions()}
      <Button size="sm" icon="check" disabled={!pythonReady || busy !== null} onclick={runCheck}>
        {busy === 'check' ? t('common_busy') : t('dataset_health_run')}
      </Button>
    {/snippet}

    {#if !pythonReady}
      <p class="muted">{engineMessage()}</p>
    {:else if !report}
      <p class="muted">{t('dataset_health_not_run')}</p>
    {:else}
      <p class:clean={report.issues.length === 0}>
        {report.issues.length === 0
          ? t('dataset_health_clean')
          : t('dataset_health_summary', { errors, warnings })}
      </p>

      <p class="muted note">
        {t('dataset_health_kinds', { boxes: report.boxes, polygons: report.polygons })}
      </p>

      {#if Object.keys(report.perClass).length > 0}
        <h4>{t('dataset_per_class')}</h4>
        <ul class="per-class">
          {#each Object.entries(report.perClass) as [id, count] (id)}
            <li><span>{nameFor(Number(id))}</span><strong>{count}</strong></li>
          {/each}
        </ul>
      {/if}

      {#if report.issues.length > 0}
        <div class="scroll-x table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('dataset_issue_file')}</th>
                <th>{t('dataset_issue_problem')}</th>
              </tr>
            </thead>
            <tbody>
              {#each report.issues.slice(0, ISSUE_LIMIT) as issue, index (index)}
                {@const image = byStem.get(stem(issue.file))}
                <tr class={issue.level}>
                  <td class="mono">
                    {#if image}
                      <button class="link" title={t('dataset_issue_open')} onclick={() => openIssue(image)}>
                        {issue.file}
                      </button>
                    {:else}
                      {issue.file}
                    {/if}
                  </td>
                  <td>{issueMessage(issue.code)}{issue.detail ? ` — ${issue.detail}` : ''}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        {#if report.issues.length > ISSUE_LIMIT}
          <p class="muted note">
            {t('dataset_issue_more', { shown: ISSUE_LIMIT, total: report.issues.length })}
          </p>
        {/if}
      {/if}
    {/if}
  </Section>

  <Section title={t('dataset_split')}>
    {#snippet actions()}
      <Button size="sm" onclick={exportConfig}>{t('dataset_export')}</Button>
      <Button size="sm" variant="cta" icon="play" disabled={!pythonReady || busy !== null || !shares} onclick={runSplit}>
        {busy === 'split' ? t('common_busy') : t('dataset_split_run')}
      </Button>
    {/snippet}

    <div class="grid">
      <Field label={t('dataset_split_shapes')} hint={t('dataset_split_shapes_hint')}>
        <select bind:value={shapes}>
          <option value="any">{t('dataset_split_shapes_any')}</option>
          <option value="segment">{t('dataset_split_shapes_segment')}</option>
          <option value="detect" disabled={mode === 'lists'}>
            {t('dataset_split_shapes_detect')}
          </option>
        </select>
      </Field>
      <Field label={t('dataset_split_mode')} hint={t('dataset_split_mode_hint')}>
        <select bind:value={mode}>
          <option value="copy">{t('dataset_split_mode_copy')}</option>
          <option value="move">{t('dataset_split_mode_move')}</option>
          <option value="lists" disabled={shapes === 'detect'}>
            {t('dataset_split_mode_lists')}
          </option>
        </select>
      </Field>
      <Field label={t('dataset_split_seed')} hint={t('dataset_split_seed_hint')}>
        <input
          type="number"
          value={open?.split.seed ?? 1337}
          onchange={(event) => setRatio('seed', Number(event.currentTarget.value))}
        />
      </Field>
    </div>
    <div class="grid">
      <Field label={t('dataset_split_train')}>
        <input
          type="number"
          step="0.05"
          min="0"
          max="1"
          value={open?.split.train ?? 0.8}
          onchange={(event) => setRatio('train', Number(event.currentTarget.value))}
        />
      </Field>
      <Field label={t('dataset_split_val')}>
        <input
          type="number"
          step="0.05"
          min="0"
          max="1"
          value={open?.split.val ?? 0.15}
          onchange={(event) => setRatio('val', Number(event.currentTarget.value))}
        />
      </Field>
      <Field label={t('dataset_split_test')}>
        <input
          type="number"
          step="0.05"
          min="0"
          max="1"
          value={open?.split.test ?? 0.05}
          onchange={(event) => setRatio('test', Number(event.currentTarget.value))}
        />
      </Field>
    </div>
    <p class="muted note shares" class:bad={!shares}>
      {shares ? t('dataset_split_shares', shares) : t('dataset_split_shares_none')}
    </p>
    <Field label={t('dataset_split_include')} inline>
      <input type="checkbox" bind:checked={includeUnlabelled} />
    </Field>

    {#if splitResult}
      <p class="result mono">
        {t('dataset_split_done', {
          train: splitResult.train,
          val: splitResult.val,
          test: splitResult.test,
          skipped: splitResult.skipped
        })}
      </p>
      {#if splitResult.skippedKind > 0}
        <p class="note">{t('dataset_split_left_out', { count: splitResult.skippedKind })}</p>
      {/if}
      {#if splitResult.converted > 0}
        <p class="note">{t('dataset_split_flattened', { count: splitResult.converted })}</p>
      {/if}
      <p class="mono muted">{splitResult.output}</p>
    {/if}
  </Section>
</div>

<style>
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: var(--space-3);
  }

  .stat {
    display: grid;
    gap: 2px;
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-sunken);
  }

  .stat strong {
    font-family: var(--font-display);
    font-size: var(--text-2xl);
    color: var(--brand);
    line-height: 1;
  }

  .stat span {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  /* The two halves of the work, told apart by colour and by their own labels: what
     trains a mask, and what can only ever train a box. */
  .kinds .stat.box strong {
    color: var(--brand);
  }

  .kinds .stat.polygon strong {
    color: var(--teal);
  }

  .kinds .stat.mixed strong {
    color: var(--amber-strong);
  }

  .note {
    margin-top: var(--space-2);
    font-size: var(--text-sm);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 0 var(--space-4);
  }

  h4 {
    margin: var(--space-3) 0 var(--space-2);
    font-size: var(--text-sm);
  }

  .shares {
    margin: 0 0 var(--space-3);
  }

  .shares.bad {
    color: var(--danger);
  }

  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--brand);
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
  }

  .per-class {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: var(--space-1) var(--space-3);
  }

  .per-class li {
    display: flex;
    justify-content: space-between;
    font-size: var(--text-sm);
    border-bottom: 1px dotted var(--border);
    padding: 2px 0;
  }

  .table-wrap {
    margin-top: var(--space-3);
    max-height: 320px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--text-sm);
  }

  th,
  td {
    text-align: left;
    padding: 5px var(--space-3);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }

  th {
    position: sticky;
    top: 0;
    background: var(--bg-sunken);
    font-size: var(--text-xs);
  }

  tr.error td:first-child {
    box-shadow: inset 3px 0 var(--danger);
  }

  tr.warning td:first-child {
    box-shadow: inset 3px 0 var(--amber);
  }

  .clean {
    color: var(--brand);
  }

  .result {
    margin-top: var(--space-3);
    font-weight: 600;
  }
</style>
