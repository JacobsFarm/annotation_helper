<script lang="ts">
  /** What can be done about an update right now. Shared by the bar and Settings. */
  import { t } from '../i18n/index.svelte'
  import { downloadUpdate, installUpdate, updateStatus } from '../state/update.svelte'
  import Button from './Button.svelte'

  const status = $derived(updateStatus())
</script>

{#if status.phase === 'available'}
  <span>{t('update_available', { version: status.version ?? '' })}</span>
  <Button size="sm" variant="primary" onclick={downloadUpdate}>
    {status.manual ? t('update_open_page') : t('update_download')}
  </Button>
{:else if status.phase === 'downloading'}
  <span>{t('update_downloading', { version: status.version ?? '', pct: status.pct })}</span>
  <progress max="100" value={status.pct}></progress>
{:else if status.phase === 'ready'}
  <span>{t('update_ready', { version: status.version ?? '' })}</span>
  <Button size="sm" variant="primary" icon="refresh" onclick={installUpdate}>
    {t('update_restart')}
  </Button>
{/if}

<style>
  progress {
    width: 160px;
    accent-color: var(--brand);
  }
</style>
