<script lang="ts">
  import { onMount } from 'svelte'
  import Toast from './lib/components/common/Toast.svelte'
  import Spinner from './lib/components/common/Spinner.svelte'
  import Button from './lib/components/common/Button.svelte'
  import Shell from './lib/components/layout/Shell.svelte'
  import EmbedView from './lib/components/embed/EmbedView.svelte'
  import { isEmbedPath } from './lib/urlLoaders'
  import { duck, duckActions } from './lib/stores/duck.svelte'
  import { getTheme, syncThemeFromStorage } from './lib/stores/theme.svelte'
  import { startUpdateChecks } from './lib/stores/update.svelte'
  import logoDark from './assets/logo.png'
  import logoLight from './assets/logo-light.png'

  // The embed viewer is a public, profile-free widget: it starts the engine
  // itself with no persistence or autosave.
  const embed = isEmbedPath()

  const initialized = $derived(duck((s) => s.isInitialized))
  const engineLoading = $derived(duck((s) => s.isLoading))
  const engineError = $derived(duck((s) => s.error))

  onMount(() => {
    // Every screen, the embed included, registers the worker: it is what
    // caches the app for offline use and what announces a new version.
    void startUpdateChecks()
    if (embed) return
    syncThemeFromStorage()
    void duckActions().initialize()
  })
</script>

<Toast />

{#if embed}
  <EmbedView />
{:else if initialized && !engineLoading}
  <Shell />
{:else if engineError && !engineLoading}
  <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center" role="alert">
    <img src={getTheme() === 'dark' ? logoDark : logoLight} alt="Paper Metadata" class="h-10 w-auto" />
    <h1 class="text-[15px] text-fg">DuckDB failed to start</h1>
    <p class="max-w-[60ch] text-[13px] text-fg-3">{engineError}</p>
    <Button onclick={() => window.location.reload()}>Try again</Button>
  </div>
{:else}
  <div class="flex h-full flex-col items-center justify-center gap-3">
    <img src={getTheme() === 'dark' ? logoDark : logoLight} alt="Paper Metadata" class="h-10 w-auto" />
    <Spinner size="lg" />
    <p class="text-xs text-fg-3">Initializing DuckDB...</p>
  </div>
{/if}
