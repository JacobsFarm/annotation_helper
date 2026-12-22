<script lang="ts">
  /** The one confirmation dialog. `<dialog>` brings the focus trap and Esc with it. */
  import { t } from '../i18n/index.svelte'
  import { answerConfirm, confirmRequest } from '../state/confirm.svelte'
  import Button from './Button.svelte'

  let dialog = $state<HTMLDialogElement | null>(null)
  const request = $derived(confirmRequest())

  $effect(() => {
    if (request && dialog && !dialog.open) dialog.showModal()
  })
</script>

{#if request}
  <dialog
    bind:this={dialog}
    aria-labelledby="confirm-title"
    aria-describedby="confirm-message"
    oncancel={(event) => {
      event.preventDefault()
      answerConfirm(false)
    }}
  >
    <h3 id="confirm-title">{request.title}</h3>
    <p id="confirm-message">{request.message}</p>
    <div class="actions">
      <!-- First in the row, so it is what has the focus: Enter by reflex does nothing. -->
      <Button onclick={() => answerConfirm(false)}>{t('common_cancel')}</Button>
      <Button
        variant={request.danger ? 'destructive' : 'primary'}
        onclick={() => answerConfirm(true)}>{request.action}</Button
      >
    </div>
  </dialog>
{/if}

<style>
  dialog {
    width: min(440px, calc(100vw - 2rem));
    padding: var(--space-5);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--bg-raised);
    color: var(--text);
    box-shadow: var(--shadow);
  }

  dialog::backdrop {
    background: oklch(15% 0.018 145 / 0.45);
  }

  p {
    margin: var(--space-2) 0 var(--space-5);
    color: var(--text-muted);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
