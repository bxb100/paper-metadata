<script lang="ts">
  import { BookOpen, ExternalLink, Star } from 'lucide-svelte'
  import Badge from '../common/Badge.svelte'
  import PageBody from '../common/PageBody.svelte'
  import PageHeader from '../common/PageHeader.svelte'
  import Panel from '../common/Panel.svelte'
  import { getTheme } from '../../stores/theme.svelte'
  import logoDark from '../../../assets/logo.png'
  import logoLight from '../../../assets/logo-light.png'
  import licenseText from '../../../../LICENSE.md?raw'

  const linkClass =
    'inline-flex items-center gap-1.5 rounded-md border border-edge bg-canvas px-2.5 py-1.5 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg'
</script>

<PageHeader title="Credits" subtitle="Open-source acknowledgments and license" />

<PageBody>
  <div class="flex max-w-3xl flex-col gap-4">
    <Panel>
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          <img
            src={getTheme() === 'dark' ? logoDark : logoLight}
            alt="Duck-UI"
            class="h-8 w-auto shrink-0"
          />
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="text-sm font-semibold text-fg">Duck-UI</h2>
              <Badge>v{__DUCK_UI_VERSION__}</Badge>
              <Badge tone="brand">MIT</Badge>
            </div>
            <p class="mt-0.5 text-xs text-fg-3">Built on Duck-UI by Caio Ricciuti.</p>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <a
            class={linkClass}
            href="https://github.com/caioricciuti/duck-ui"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Star size={13} class="text-fg-3" />
            GitHub
            <ExternalLink size={11} class="text-fg-4" />
          </a>
          <a
            class={linkClass}
            href="https://docs.duckui.com/"
            target="_blank"
            rel="noopener noreferrer"
          >
            <BookOpen size={13} class="text-fg-3" />
            Docs
            <ExternalLink size={11} class="text-fg-4" />
          </a>
        </div>
      </div>
    </Panel>

    <Panel title="License">
      <pre class="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-fg-2">{licenseText.trim()}</pre>
    </Panel>
  </div>
</PageBody>
