<script lang="ts">
  /**
   * A strip above the app when there is a new version. Not a dialog: it takes a row of
   * its own, so it never covers the image and never takes the keyboard.
   */
  import { t } from '../i18n/index.svelte'
  import { dismissUpdate, showUpdateBar } from '../state/update.svelte'
  import Button from './Button.svelte'
  import UpdateActions from './UpdateActions.svelte'
</script>

{#if showUpdateBar()}
  <div class="bar" role="status">
    <UpdateActions />
    <Button size="sm" variant="ghost" onclick={dismissUpdate}>{t('update_later')}</Button>
  </div>
{/if}

<style>
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    padding: var(--space-1) var(--space-3);
    background: var(--brand-soft);
    border-bottom: 1px solid var(--border);
    font-size: var(--text-sm);
  }
</style>
