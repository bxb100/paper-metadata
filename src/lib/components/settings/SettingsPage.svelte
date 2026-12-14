<script lang="ts">
  import PageHeader from '../common/PageHeader.svelte'
  import PageBody from '../common/PageBody.svelte'
  import AISettings from './AISettings.svelte'
  import GeneralSettings from './GeneralSettings.svelte'
  import PerformanceSettings from './PerformanceSettings.svelte'
  import { getSection } from '../../stores/router.svelte'
  import { sectionsFor } from '@/lib/routes'

  const section = $derived(getSection() ?? 'general')
  const label = $derived(sectionsFor('settings').find((s) => s.id === section)?.label ?? '')
</script>

<PageHeader title="Settings" subtitle={label} />

<PageBody>
  <div class="max-w-3xl">
    {#if section === 'ai'}
      <AISettings />
    {:else if section === 'performance'}
      <PerformanceSettings />
    {:else}
      <GeneralSettings />
    {/if}
  </div>
</PageBody>
