<script lang="ts">
  /**
   * The annotate screen: image list, canvas, class and shape panels.
   *
   * Everything here is arrangement. The drawing logic lives in `lib/canvas`, the data in
   * `lib/state`, and this file only wires keys and buttons to them.
   */
  import { onMount, untrack } from 'svelte'
  import Button from '../lib/components/Button.svelte'
  import Icon from '../lib/components/Icon.svelte'
  import Viewport from '../lib/canvas/Viewport.svelte'
  import { toolById } from '../lib/canvas/tools'
  import { t, type MessageKey } from '../lib/i18n/index.svelte'
  import { api, safeCall } from '../lib/api'
  import {
    canRedo,
    canUndo,
    clearAnnotation,
    current,
    hasManualEdits,
    isDirty,
    isSaving,
    loadAnnotation,
    redo,
    removePredicted,
    removeSelected,
    removeShape,
    saveAnnotation,
    saveAsBackground,
    select,
    selectAll,
    selectedIds,
    setClassOfSelected,
    shapes,
    undo
  } from '../lib/state/annotations.svelte'
  import {
    canDownload,
    cancelPredict,
    canPredict,
    engineMessage,
    isPredicting,
    predictCurrent,
    predictProgress,
    requirePackages
  } from '../lib/state/ai.svelte'
  import { askConfirm, isConfirming } from '../lib/state/confirm.svelte'
  import {
    canStep,
    currentEntry,
    currentIndex,
    datasetFilter,
    datasetSummary,
    goToFile,
    isLoading,
    loadDataset,
    removeEntry,
    searchQuery,
    setFilter,
    setSearchQuery,
    step,
    total,
    visibleEntries,
    type DatasetFilter
  } from '../lib/state/dataset.svelte'
  import { activeClassId, classes, colorFor, nameFor, project } from '../lib/state/project.svelte'
  import { setActiveClass } from '../lib/state/project.svelte'
  import { settings, updateSettings } from '../lib/state/settings.svelte'
  import { dismissToast, pushToast } from '../lib/state/toast.svelte'
  import {
    activeTool,
    clearSmart,
    cursorPosition,
    eraserSize,
    ERASER_MAX,
    ERASER_MIN,
    isSmartBusy,
    resetDraft,
    setActiveTool,
    setEraserSize,
    smartClicks,
    smartPreview,
    stepEraserSize,
    type ToolId
  } from '../lib/state/tool.svelte'
  import { commit as acceptSmart } from '../lib/canvas/tools/smart'
  import { actualSize, fit, viewport, zoomStep } from '../lib/state/viewport.svelte'

  const FILTERS: DatasetFilter[] = ['all', 'todo', 'done', 'boxes', 'polygons']
  const FILTER_LABELS = {
    all: 'annotate_filter_all',
    todo: 'annotate_filter_todo',
    done: 'annotate_filter_done',
    boxes: 'annotate_filter_boxes',
    polygons: 'annotate_filter_polygons'
  } as const

  /**
   * The two halves of the work, marked per image.
   *
   * Not decoration: a box-only image cannot train segmentation, and a file holding both
   * kinds breaks it outright, so which one an image is has to be visible before the
   * dataset screen says so about five hundred of them at once.
   */
  const KIND_LABELS = {
    box: 'annotate_kind_box',
    polygon: 'annotate_kind_polygon',
    mixed: 'annotate_kind_mixed'
  } as const

  const KIND_HINTS = {
    box: 'annotate_kind_box_hint',
    polygon: 'annotate_kind_polygon_hint',
    mixed: 'annotate_kind_mixed_hint'
  } as const

  const TOOL_BUTTONS: {
    id: ToolId
    icon: 'select' | 'box' | 'polygon' | 'pan' | 'eraser' | 'magic'
    label: MessageKey
    key: string
    /** Needs the Python engine, so it says so instead of doing nothing when pressed. */
    needsAi?: boolean
  }[] = [
    { id: 'select', icon: 'select', label: 'annotate_tool_select', key: 'V' },
    { id: 'box', icon: 'box', label: 'annotate_tool_box', key: 'B' },
    { id: 'polygon', icon: 'polygon', label: 'annotate_tool_polygon', key: 'P' },
    { id: 'smart', icon: 'magic', label: 'annotate_tool_smart', key: 'S', needsAi: true },
    { id: 'erase', icon: 'eraser', label: 'annotate_tool_erase', key: 'G' },
    { id: 'pan', icon: 'pan', label: 'annotate_tool_pan', key: 'H' }
  ]

  let lastLoaded: string | null = null
  let fileList = $state<HTMLUListElement | null>(null)
  let eraserPanel = $state(false)

  const entry = $derived(currentEntry())
  const annotation = $derived(current())
  const projectRoot = $derived(project()?.root ?? '')
  const summary = $derived(datasetSummary())
  const labelledPct = $derived(summary.total > 0 ? (summary.labelled / summary.total) * 100 : 0)
  /**
   * The label file on screen belongs to the image on screen. Not so for the moment
   * between opening an image and its labels arriving, and a save in that moment would
   * mark the *previous* image as done.
   */
  const ready = $derived(annotation !== null && annotation.imageFile === entry?.file)

  onMount(() => {
    const open = project()
    if (open) void loadDataset(open.root)
    // A look at another screen is not leaving the image: unsaved work is kept, and is
    // still there on the way back. Without any, the label file is simply read again.
    return () => {
      if (!isDirty()) clearAnnotation()
    }
  })

  // Load the label file whenever a different image becomes current, however it did: keys,
  // a click in the list, a refresh. So this is also the one place that can say work was
  // left behind. Everything but the entry is untracked, or it would re-trigger itself.
  $effect(() => {
    const file = entry?.file ?? null
    if (file === lastLoaded) return
    const previous = lastLoaded
    lastLoaded = file
    untrack(() => open(file, previous))
  })

  function open(file: string | null, previous: string | null): void {
    // Already loaded: back from another screen, or a save renamed the image on its way
    // out of the inbox. Reading it again would throw the undo history away.
    if (file && current()?.imageFile === file) return
    if (hasManualEdits()) pushToast('info', t('annotate_left_unsaved'), previous ?? undefined)
    // Whatever was half-drawn belonged to the image you just left, including a smart
    // selection whose clicks point at pixels that are no longer there.
    resetDraft()
    if (projectRoot && file) void loadAnnotation(projectRoot, file)
    else clearAnnotation()
  }

  // Keep the open image in sight while the arrow keys walk through a long list.
  $effect(() => {
    if (currentIndex() < 0) return
    fileList?.querySelector('.file.active')?.scrollIntoView({ block: 'nearest' })
  })

  /**
   * Predict without being asked, when the switch under the predict button is on.
   *
   * Only for an image nobody has looked at yet: on a reviewed image, or one that
   * already carries shapes, an unrequested prediction would append a second copy of
   * work that is already there. `imageFile` must match the entry, so this waits for
   * the label file rather than predicting against the image still on screen.
   *
   * `predicted` is deliberately not reactive: it stops a prediction that found nothing
   * from being asked for again, and it must not re-trigger this effect when it is set.
   * The effect also re-runs when a prediction ends, which is what lets an image opened
   * while the model was still busy get its turn.
   */
  let predicted: string | null = null
  $effect(() => {
    if (!settings().autoPredict || !canPredict() || isPredicting()) return
    const file = entry?.file
    const loaded = annotation
    if (!file || !loaded || loaded.imageFile !== file) return
    if (loaded.reviewed || loaded.shapes.length > 0 || predicted === file) return
    predicted = file
    void predictCurrent(file)
  })

  /**
   * Move to another image. Deliberately writes nothing.
   *
   * A label file is only written by Enter, Ctrl+S or the Save button, so flipping through
   * with the arrow keys can never turn a prediction into a finished annotation behind
   * your back - which is the whole point of predicting on load: you look, and you accept
   * what is worth accepting.
   *
   * Work you did by hand is a different matter, so leaving that behind says so out loud,
   * in `open` above.
   * A prediction you never touched is not work, and stays quiet.
   */
  function navigate(delta: number): void {
    step(delta)
  }

  async function save(): Promise<void> {
    if (projectRoot && ready && (await saveAnnotation(projectRoot))) forgetTrashToast()
  }

  async function markBackground(): Promise<void> {
    if (projectRoot && ready && (await saveAsBackground(projectRoot))) forgetTrashToast()
  }

  /**
   * Move the current image to the project recycle bin. The button asks first; the space
   * bar does not, because a confirm dialog on every skip would defeat the shortcut. Both
   * offer to take it back; later on, the dataset screen still can.
   */
  async function trashCurrent(confirmFirst = true): Promise<void> {
    if (!entry || !projectRoot) return
    const { file, area, labelled } = entry
    const root = projectRoot
    if (confirmFirst) {
      const agreed = await askConfirm({
        title: file,
        message: t('annotate_delete_confirm'),
        action: t('annotate_delete_action'),
        danger: true
      })
      if (!agreed) return
    }
    const result = await safeCall(() => api.files.trash({ root: root, file, area }))
    if (!result) return
    // Thrown away on purpose, so there is no unsaved work to warn about.
    if (current()?.imageFile === file) clearAnnotation()
    removeEntry(file)
    trashToast = pushToast('info', t('annotate_skipped'), file, {
      label: t('common_undo'),
      run: () => void untrash(root, file, labelled ? 2 : 1)
    })
  }

  let trashToast: number | null = null

  /**
   * Taking it back undoes the newest file operations, so the offer has to go as soon as
   * there is a newer one: saving can move an image out of the inbox.
   */
  function forgetTrashToast(): void {
    if (trashToast !== null) dismissToast(trashToast)
    trashToast = null
  }

  /** The image and its label file went into the bin as two operations, label last. */
  async function untrash(root: string, file: string, operations: number): Promise<void> {
    for (let i = 0; i < operations; i++) {
      if (!(await safeCall(() => api.files.undo(root)))) return
    }
    if (project()?.root !== root) return
    await loadDataset(root)
    goToFile(file)
  }

  /** The inbox, so dropping images in is one click rather than a path to remember. */
  async function openInbox(): Promise<void> {
    const open = project()
    if (open) await safeCall(() => api.app.openPath(`${open.root}/${open.paths.input}`))
  }

  /** Why an AI button does not work yet, or what pressing it will do. */
  function aiHint(): string {
    return canDownload() ? t('packages_download_hint') : engineMessage()
  }

  async function predict(): Promise<void> {
    if (entry && ready && requirePackages()) await predictCurrent(entry.file)
  }

  function refit(): void {
    if (annotation) fit({ width: annotation.width, height: annotation.height })
  }

  /**
   * Picking the eraser opens its size panel, and pressing the button again closes it -
   * the same place you reach for the tool is the place you resize it. Every other tool
   * closes the panel, because a floating box over the canvas that belongs to a tool you
   * are no longer using is just something in the way.
   */
  function pickTool(id: ToolId, fromButton = false): void {
    if (id === 'erase') eraserPanel = !(fromButton && activeTool() === 'erase' && eraserPanel)
    else eraserPanel = false
    setActiveTool(id)
  }

  /**
   * Whether the focused control needs this key itself. A text field needs all of them; a
   * switch only the space bar and a slider only the arrows, and flipping one of those
   * must not leave the rest of the shortcuts dead.
   */
  function keepsKey(target: HTMLElement, key: string): boolean {
    if (target.matches('input[type="checkbox"]')) return key === ' '
    if (target.matches('input[type="range"]')) return /^(Arrow|Page|Home|End)/.test(key)
    return target.matches('input, textarea, select')
  }

  /**
   * A button clicked with the mouse gives the keyboard back. It would otherwise keep the
   * focus, and Enter would press it again instead of saving. `detail` is 0 for a click
   * that came from the keyboard, and there the focus has to stay where it is.
   */
  function releaseFocus(event: MouseEvent): void {
    if (event.detail === 0 || isConfirming()) return
    const button = (event.target as Element | null)?.closest('button')
    if (button && button === document.activeElement) button.blur()
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (isConfirming()) return
    const target = event.target as HTMLElement | null
    if (target && keepsKey(target, event.key)) {
      if (event.key === 'Escape') target.blur()
      return
    }

    // A focused button already answers to Enter and space with its own click. Leaving
    // those two alone there stops one keypress from both pressing a button and saving.
    if (target?.tagName === 'BUTTON' && (event.key === 'Enter' || event.key === ' ')) return

    // Tools get first refusal, so Esc and Enter mean what the active tool needs.
    if (toolById(activeTool()).onKeyDown?.(event)) {
      event.preventDefault()
      return
    }

    const ctrl = event.ctrlKey || event.metaKey
    // Lower case, so caps lock does not switch every shortcut off.
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    if (ctrl && key === 's') {
      event.preventDefault()
      void save()
      return
    }
    if (ctrl && (key === 'z' || key === 'y')) {
      event.preventDefault()
      if (event.shiftKey || key === 'y') redo()
      else undo()
      return
    }
    if (ctrl && key === 'a') {
      event.preventDefault()
      pickTool('select')
      selectAll()
      return
    }
    if (ctrl && event.key === '0') {
      event.preventDefault()
      if (annotation) actualSize({ width: annotation.width, height: annotation.height })
      return
    }
    if (ctrl) return

    switch (key) {
      case 'ArrowRight':
      case 'PageDown':
        navigate(1)
        break
      case 'ArrowLeft':
      case 'PageUp':
        navigate(-1)
        break
      case 'Enter':
        void save()
        break
      case ' ':
        void trashCurrent(false)
        break
      case 'Delete':
      case 'Backspace':
        removeSelected()
        break
      case 'Escape':
        // The eraser panel first: Esc closes what is on top, not the selection under it.
        if (eraserPanel) eraserPanel = false
        else select(null)
        break
      case 'v':
        pickTool('select')
        break
      case 'b':
        pickTool('box')
        break
      case 'p':
        pickTool('polygon')
        break
      case 's':
        if (requirePackages()) pickTool('smart')
        break
      case 'g':
        pickTool('erase')
        break
      case 'h':
        pickTool('pan')
        break
      // The image-editor convention for brush size, and it only means that while the
      // eraser is the tool in hand.
      case '[':
      case ']':
        if (activeTool() !== 'erase') return
        stepEraserSize(event.key === '[' ? -1 : 1)
        break
      case 'f':
        refit()
        break
      case 'n':
        void markBackground()
        break
      case 'e':
        void predict()
        break
      default:
        // 1-9 pick a class, and re-class the selection if there is one.
        if (/^[1-9]$/.test(event.key)) {
          const picked = classes()[Number(event.key) - 1]
          if (picked) {
            setActiveClass(picked.id)
            if (selectedIds().length > 0) setClassOfSelected(picked.id)
          }
        }
        return
    }
    event.preventDefault()
  }
</script>

<svelte:window onkeydown={onKeyDown} onclick={releaseFocus} />

<div class="annotate">
  <!-- image list -->
  <aside class="sidebar">
    <div class="panel-head">
      <h3>{t('annotate_images')}</h3>
      <div class="group">
        <Button
          size="sm"
          variant="ghost"
          icon="folder"
          title={t('annotate_open_input')}
          onclick={openInbox}
        />
        <Button
          size="sm"
          variant="ghost"
          icon="refresh"
          title={t('common_refresh')}
          onclick={() => projectRoot && loadDataset(projectRoot)}
        />
      </div>
    </div>
    {#if summary.total > 0}
      <div class="overall">
        <div class="progress"><div class="bar" style:width="{labelledPct}%"></div></div>
        <span class="muted">
          {t('annotate_progress', { done: summary.labelled, total: summary.total })}
        </span>
      </div>
    {/if}
    <div class="filters">
      {#each FILTERS as id (id)}
        <button class="chip" class:active={datasetFilter() === id} onclick={() => setFilter(id)}>
          {t(FILTER_LABELS[id])}
        </button>
      {/each}
    </div>
    <input
      class="search"
      type="search"
      placeholder={t('annotate_search')}
      value={searchQuery()}
      oninput={(event) => setSearchQuery(event.currentTarget.value)}
    />
    <ul class="scroll files" bind:this={fileList}>
      {#each visibleEntries() as item, index (item.file)}
        <li>
          <button class="file" class:active={index === currentIndex()} onclick={() => goToFile(item.file)}>
            <span class="dot" class:done={item.labelled} class:background={item.labelled && item.shapeCount === 0}
            ></span>
            <span class="filename" title={item.file}>{item.file}</span>
            {#if item.area === 'input'}
              <span class="badge" title={t('annotate_pending_hint')}>{t('annotate_pending')}</span>
            {/if}
            {#if item.kind === 'box' || item.kind === 'polygon' || item.kind === 'mixed'}
              <span class="kind-tag {item.kind}" title={t(KIND_HINTS[item.kind])}>
                {t(KIND_LABELS[item.kind])}
              </span>
            {/if}
            {#if item.labelled}<span class="count muted">{item.shapeCount}</span>{/if}
          </button>
        </li>
      {:else}
        <li class="empty">
          {#if isLoading()}
            <p class="muted">{t('common_loading')}</p>
          {:else if summary.total > 0}
            <p class="muted">{t('annotate_no_match')}</p>
            <Button
              size="sm"
              onclick={() => {
                setFilter('all')
                setSearchQuery('')
              }}>{t('annotate_no_match_reset')}</Button
            >
          {:else}
            <p>{t('annotate_no_images')}</p>
            <p class="muted">{t('annotate_no_images_hint')}</p>
            <Button size="sm" icon="folder" onclick={openInbox}>{t('annotate_open_input')}</Button>
          {/if}
        </li>
      {/each}
    </ul>
  </aside>

  <!-- canvas column -->
  <section class="canvas-column">
    <div class="toolbar">
      <div class="group">
        {#each TOOL_BUTTONS as button (button.id)}
          <Button
            size="sm"
            variant="ghost"
            icon={button.icon}
            title={button.needsAi && !canPredict()
              ? aiHint()
              : `${t(button.label)} (${button.key})`}
            active={activeTool() === button.id}
            disabled={button.needsAi === true && !canPredict() && !canDownload()}
            onclick={() => {
              if (!button.needsAi || requirePackages()) pickTool(button.id, true)
            }}
          />
        {/each}
      </div>

      <div class="group">
        <Button size="sm" variant="ghost" icon="zoomOut" title={t('annotate_zoom_out')} onclick={() => zoomStep(-1)} />
        <Button size="sm" variant="ghost" icon="zoomIn" title={t('annotate_zoom_in')} onclick={() => zoomStep(1)} />
        <Button size="sm" variant="ghost" icon="fit" title="{t('annotate_zoom_fit')} (F)" onclick={refit} />
      </div>

      <div class="group">
        <Button size="sm" variant="ghost" icon="undo" title="{t('common_undo')} (Ctrl+Z)" disabled={!canUndo()} onclick={undo} />
        <Button size="sm" variant="ghost" icon="redo" title="{t('common_redo')} (Ctrl+Y)" disabled={!canRedo()} onclick={redo} />
      </div>

      <div class="spacer"></div>

      <div class="group plain">
        <Button
          size="sm"
          variant="ghost"
          icon="previous"
          title="{t('annotate_previous')} (←)"
          disabled={!canStep(-1)}
          onclick={() => navigate(-1)}
        />
        <span class="counter mono">
          {t('annotate_status_counter', { index: currentIndex() < 0 ? '–' : currentIndex() + 1, total: total() })}
        </span>
        <Button
          size="sm"
          variant="ghost"
          icon="next"
          title="{t('annotate_next')} (→)"
          disabled={!canStep(1)}
          onclick={() => navigate(1)}
        />
      </div>

      <div class="group plain actions">
        <Button
          size="sm"
          icon="background"
          title={t('annotate_mark_background_hint')}
          disabled={!ready}
          onclick={markBackground}>{t('annotate_background_badge')}</Button
        >
        <Button
          size="sm"
          variant="danger"
          icon="trash"
          title={t('annotate_delete_image')}
          disabled={!entry}
          onclick={() => trashCurrent(true)}
        />
        <Button
          size="sm"
          variant="cta"
          icon="save"
          title={t('annotate_save')}
          disabled={!ready || isSaving()}
          onclick={save}
        >
          {isSaving() ? t('common_saving') : t('common_save')}
        </Button>
      </div>
    </div>

    <div class="canvas">
      {#if entry && annotation}
        <Viewport
          url={entry.url}
          width={annotation.width}
          height={annotation.height}
          shapes={ready ? shapes() : []}
          selected={selectedIds()}
        />
      {:else if !entry}
        <div class="empty">{isLoading() ? t('common_loading') : t('annotate_no_images')}</div>
      {/if}

      <!-- Click-to-segment: accept or discard, where the mask is, not across the screen
           in a panel. Enter and Esc do the same two things. -->
      {#if activeTool() === 'smart' && smartClicks().length > 0}
        <div class="smart-bar">
          {#if isSmartBusy()}
            <span class="muted">{t('annotate_smart_working')}</span>
          {:else}
            <span class="muted">
              {t('annotate_smart_clicks', { count: smartClicks().length })}
              {#if smartPreview().length > 1}
                · {t('annotate_smart_parts', { count: smartPreview().length })}
              {/if}
            </span>
          {/if}
          <Button
            size="sm"
            variant="primary"
            icon="check"
            disabled={smartPreview().length === 0}
            onclick={acceptSmart}
          >
            {t('annotate_smart_accept')}
          </Button>
          <Button size="sm" variant="ghost" icon="close" onclick={clearSmart}>
            {t('annotate_smart_discard')}
          </Button>
        </div>
      {/if}

      <!-- Brush-size popover, in the corner of the canvas rather than in the toolbar:
           the preview dot only means something next to the image it erases on. -->
      {#if activeTool() === 'erase' && eraserPanel}
        <div class="eraser-panel">
          <div class="eraser-head">
            <Icon name="eraser" size={13} />
            <span class="eraser-title">{t('annotate_eraser')}</span>
            <button
              class="row-delete"
              title={t('common_close')}
              aria-label={t('common_close')}
              onclick={() => (eraserPanel = false)}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
          <div class="eraser-body">
            <div class="eraser-preview">
              <span
                style:width="{Math.min(eraserSize(), 44)}px"
                style:height="{Math.min(eraserSize(), 44)}px"
              ></span>
            </div>
            <label class="eraser-slider">
              <span class="muted">{t('annotate_eraser_size')}</span>
              <input
                type="range"
                min={ERASER_MIN}
                max={ERASER_MAX}
                value={eraserSize()}
                oninput={(event) => setEraserSize(Number(event.currentTarget.value))}
              />
            </label>
            <span class="eraser-value mono">{eraserSize()}</span>
          </div>
          <p class="eraser-keys muted">{t('annotate_eraser_keys')}</p>
        </div>
      {/if}
    </div>

    <div class="statusbar mono">
      <span class="tool-hint" title={t(toolById(activeTool()).hintKey)}>
        {t(toolById(activeTool()).hintKey)}
      </span>
      {#if cursorPosition()}
        <span>
          {t('annotate_status_position', {
            x: Math.round(cursorPosition()!.x),
            y: Math.round(cursorPosition()!.y)
          })}
        </span>
      {/if}
      {#if annotation}
        <span>{t('annotate_status_size', { width: annotation.width, height: annotation.height })}</span>
        <span>{t('annotate_status_shapes', { count: shapes().length })}</span>
      {/if}
      <span>{t('annotate_status_zoom', { percent: Math.round(viewport().scale * 100) })}</span>
      {#if isDirty()}<span class="dirty">{t('annotate_unsaved')}</span>{/if}
    </div>
  </section>

  <!-- classes + shapes -->
  <aside class="sidebar right">
    <div class="panel-head"><h3>{t('annotate_classes')}</h3></div>
    <ul class="classes">
      {#each classes() as item, index (item.id)}
        <li>
          <button
            class="class"
            class:active={activeClassId() === item.id}
            onclick={() => {
              setActiveClass(item.id)
              if (selectedIds().length > 0) setClassOfSelected(item.id)
            }}
          >
            <span class="swatch" style:background={item.color}></span>
            <span class="filename">{item.name}</span>
            {#if index < 9}<kbd>{index + 1}</kbd>{/if}
          </button>
        </li>
      {/each}
    </ul>

    <div class="panel-head">
      <h3>{t('annotate_shapes')} <span class="tally muted">{shapes().length}</span></h3>
      {#if shapes().some((s) => s.source === 'ai')}
        <Button
          size="sm"
          variant="ghost"
          icon="trash"
          title={t('annotate_clear_ai')}
          onclick={removePredicted}
        />
      {/if}
    </div>
    <ul class="scroll shapes">
      {#each shapes() as shape (shape.id)}
        <li>
          <button
            class="shape-row"
            class:active={selectedIds().includes(shape.id)}
            onclick={() => select(shape.id)}
          >
            <span class="swatch" style:background={colorFor(shape.classId)}></span>
            <span class="filename">{nameFor(shape.classId)}</span>
            <span class="muted kind">
              {shape.kind === 'box' ? t('annotate_shape_box') : t('annotate_shape_polygon')}
            </span>
            {#if shape.source === 'ai'}<span class="badge">{t('annotate_source_ai')}</span>{/if}
          </button>
          <button
            class="row-delete"
            title={t('common_delete')}
            aria-label={t('common_delete')}
            onclick={() => removeShape(shape.id)}
          >
            <Icon name="close" size={13} />
          </button>
        </li>
      {:else}
        <li class="empty muted">{t('annotate_shapes_empty')}</li>
      {/each}
    </ul>

    <div class="predict">
      {#if isPredicting()}
        <div class="progress"><div class="bar" style:width="{predictProgress()}%"></div></div>
        <Button size="sm" variant="ghost" icon="stop" onclick={cancelPredict}>
          {t('annotate_predict_cancel')}
        </Button>
      {:else}
        <Button
          size="sm"
          variant="primary"
          icon="predict"
          disabled={(!canPredict() && !canDownload()) || !entry}
          title={canPredict() ? `${t('annotate_predict')} (E)` : aiHint()}
          onclick={predict}
        >
          {t('annotate_predict')}
        </Button>
      {/if}

      <label class="auto" title={canPredict() ? t('annotate_auto_predict_hint') : aiHint()}>
        <input
          type="checkbox"
          role="switch"
          checked={settings().autoPredict}
          disabled={!canPredict()}
          onchange={(event) => updateSettings({ autoPredict: event.currentTarget.checked })}
        />
        <span class="auto-name">{t('annotate_auto_predict')}</span>
        <span class="auto-state">{settings().autoPredict ? t('common_on') : t('common_off')}</span>
      </label>
    </div>
  </aside>
</div>

<style>
  .annotate {
    display: grid;
    grid-template-columns: var(--sidebar-width) 1fr var(--sidebar-width);
    height: 100%;
    min-height: 0;
  }

  .sidebar {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid var(--border);
    background: var(--bg);
  }

  .sidebar.right {
    border-right: none;
    border-left: 1px solid var(--border);
  }

  .panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    /* As tall with a button in it as without, and level with the toolbar. */
    min-height: 45px;
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--border);
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3) 0;
  }

  .overall {
    display: grid;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3) 0;
    font-size: var(--text-xs);
  }

  .tally {
    font-size: var(--text-sm);
    font-weight: 400;
  }

  .chip {
    flex: 1 1 auto;
    white-space: nowrap;
    padding: 2px 7px;
    font-size: var(--text-xs);
    border: 1px solid var(--border);
    border-radius: 999px;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
  }

  .chip:hover {
    border-color: var(--border-strong);
    color: var(--text);
  }

  .chip.active {
    background: var(--brand-soft);
    border-color: var(--brand);
    color: var(--brand);
  }

  .search {
    margin: var(--space-2) var(--space-3);
    height: 28px;
    padding: 0 var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-raised);
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0 var(--space-2);
  }

  .files,
  .shapes {
    flex: 1;
    min-height: 0;
    padding-bottom: var(--space-2);
  }

  .classes {
    padding-block: var(--space-2);
    /* Many classes scroll in their own half, and leave the shape list its place. */
    max-height: 45%;
    overflow-y: auto;
    flex: none;
    border-bottom: 1px solid var(--border);
  }

  .shapes {
    padding-top: var(--space-2);
  }

  /* Rows out of sight cost no layout, which is what keeps a list of thousands light. */
  .files li:not(.empty) {
    content-visibility: auto;
    contain-intrinsic-size: auto 32px;
  }

  .shapes li {
    display: flex;
    align-items: center;
  }

  .file,
  .class,
  .shape-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    padding: 5px var(--space-2);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    cursor: pointer;
    text-align: left;
    font-size: var(--text-sm);
  }

  .file:hover,
  .class:hover,
  .shape-row:hover {
    background: var(--bg-sunken);
  }

  .file.active,
  .class.active,
  .shape-row.active {
    background: var(--brand-soft);
    border-color: var(--brand);
  }

  .filename {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count,
  .kind {
    font-size: var(--text-xs);
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--border-strong);
    flex: none;
  }

  .dot.done {
    background: var(--brand);
  }

  .dot.background {
    background: var(--teal);
  }

  .swatch {
    width: 11px;
    height: 11px;
    border-radius: 3px;
    flex: none;
  }

  kbd {
    font-family: var(--font-mono);
    font-size: 10px;
    padding: 1px 4px;
    border: 1px solid var(--border);
    border-radius: 3px;
    color: var(--text-muted);
  }

  .badge {
    font-size: 9px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--brand-soft);
    color: var(--brand);
  }

  /* Box and polygon are told apart by colour *and* by word: colour alone would leave
     the distinction invisible to anyone who cannot see the difference between them. */
  .kind-tag {
    font-size: 9px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 1px 5px;
    border-radius: 999px;
    border: 1px solid currentcolor;
    flex: none;
  }

  .kind-tag.box {
    color: var(--brand);
  }

  .kind-tag.polygon {
    color: var(--teal);
  }

  .kind-tag.mixed {
    color: var(--amber-strong);
  }

  .row-delete {
    background: none;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 4px;
    border-radius: var(--radius-sm);
  }

  .row-delete:hover {
    color: var(--danger);
  }

  .canvas-column {
    display: grid;
    grid-template-rows: auto 1fr auto;
    min-width: 0;
    min-height: 0;
  }

  .toolbar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 45px;
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    flex-wrap: wrap;
  }

  .toolbar .group:not(.plain) {
    padding-right: var(--space-2);
    border-right: 1px solid var(--border);
  }

  .group {
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }

  .counter {
    font-size: var(--text-sm);
    color: var(--text-muted);
    min-width: 5ch;
    text-align: center;
  }

  .canvas {
    min-height: 0;
    position: relative;
  }

  .smart-bar {
    position: absolute;
    left: 50%;
    bottom: var(--space-3);
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-raised);
    box-shadow: var(--shadow);
    font-size: var(--text-xs);
    white-space: nowrap;
  }

  .eraser-panel {
    position: absolute;
    top: var(--space-3);
    left: var(--space-3);
    width: 232px;
    padding: var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-raised);
    box-shadow: var(--shadow);
    display: grid;
    gap: var(--space-2);
  }

  .eraser-head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--text-muted);
  }

  .eraser-title {
    flex: 1;
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--text);
  }

  .eraser-body {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  /* A dot the size of the eraser, so the number is not the only thing to go on. It stops
     growing at the edge of its box; past that the circle on the canvas is the truth. */
  .eraser-preview {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    flex: none;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-sunken);
    overflow: hidden;
  }

  .eraser-preview span {
    border-radius: 50%;
    background: oklch(58% 0.19 27 / 0.12);
    border: 1px solid var(--danger);
  }

  .eraser-slider {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 2px;
    font-size: var(--text-xs);
  }

  .eraser-slider input {
    width: 100%;
    accent-color: var(--danger);
  }

  .eraser-value {
    width: 4ch;
    text-align: right;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .eraser-keys {
    margin: 0;
    font-size: var(--text-xs);
  }

  .statusbar {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-1) var(--space-3);
    border-top: 1px solid var(--border);
    background: var(--bg-sunken);
    color: var(--text-muted);
    font-size: var(--text-xs);
    min-height: 26px;
  }

  .statusbar > span {
    flex: none;
  }

  .statusbar .tool-hint {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-body);
  }

  .dirty {
    color: var(--amber-strong);
    font-weight: 600;
  }

  .predict {
    padding: var(--space-3);
    border-top: 1px solid var(--border);
    display: grid;
    gap: var(--space-2);
  }

  .progress {
    height: 4px;
    border-radius: 999px;
    background: var(--bg-sunken);
    overflow: hidden;
  }

  .bar {
    height: 100%;
    background: var(--brand);
    transition: width 150ms ease;
  }

  .auto {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-xs);
    color: var(--text-muted);
    cursor: pointer;
  }

  .auto:has(input:disabled) {
    opacity: 0.5;
    cursor: default;
  }

  .auto-name {
    flex: 1;
    min-width: 0;
  }

  .auto-state {
    font-family: var(--font-mono);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  /* A switch rather than a checkbox: this is an on/off mode, not a form value. */
  .auto input {
    appearance: none;
    flex: none;
    width: 28px;
    height: 16px;
    margin: 0;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    background: var(--bg-sunken);
    cursor: inherit;
    transition: background 120ms ease, border-color 120ms ease;
  }

  .auto input::before {
    content: '';
    display: block;
    width: 10px;
    height: 10px;
    margin: 2px;
    border-radius: 50%;
    background: var(--border-strong);
    transition: transform 120ms ease, background 120ms ease;
  }

  .auto input:checked {
    background: var(--brand);
    border-color: var(--brand);
  }

  .auto input:checked::before {
    background: var(--bg-raised);
    transform: translateX(12px);
  }

  .auto input:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }

  .empty {
    padding: var(--space-4);
    text-align: center;
    font-size: var(--text-sm);
  }

  .files .empty {
    display: grid;
    gap: var(--space-2);
    justify-items: center;
  }

  @media (max-width: 1180px) {
    .annotate {
      grid-template-columns: 210px 1fr 210px;
    }

    .filters {
      gap: 2px;
    }

    .chip {
      padding-inline: 3px;
    }
  }
</style>
