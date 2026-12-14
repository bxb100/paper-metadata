<script lang="ts">
  import { tick } from 'svelte'
  import { Search, X, Hash, FilterX, Database, ChartNoAxesColumn, Columns3 } from 'lucide-svelte'
  import VirtualTable from '../table/VirtualTable.svelte'
  import Button from '../common/Button.svelte'
  import Spinner from '../common/Spinner.svelte'
  import ExportMenu from './ExportMenu.svelte'
  import { getFormatNumbers, toggleFormatNumbers } from '../../stores/number-format.svelte'
  import { getHeaderStats, toggleHeaderStats } from '../../stores/header-stats.svelte'
  import { computeColumnStats, sampleRows } from '../../utils/stats'
  import { formatNumber } from '../../utils/format'
  import { cellText } from '../../utils/column-types'
  import {
    cycleSort, filterRows, sortRows, type ColumnFilter, type ResultSort,
  } from '../../utils/result-filters'
  import { getUiConfig } from '@/lib/appConfig'
  import {
    gridToRows, projectVisibleGrid, resolveDefaultHiddenColumns, resultToGrid,
  } from '@/lib/resultTable/gridData'
  import { createTableExporters } from '@/lib/resultTable/tableExport'
  import { formatQueryTime } from '@/lib/resultMessages'
  import * as toast from '../../stores/toast.svelte'
  import type { QueryResult } from '@/store/types'
  import type { ColumnMeta } from '@/lib/types/query'
  import type { DataRow } from '@/lib/resultTable/types'

  interface Props {
    meta: ColumnMeta[]
    data: unknown[][]
    /** Original row objects, handed to the exporters untouched. */
    rows: DataRow[]
    durationMs?: number
    /** Hide the footer tools in embedded uses such as chat or diff views. */
    compact?: boolean
    /**
     * Given for a result that holds only part of the answer. Sorting and
     * filtering then run in the engine over the whole answer, since doing it
     * over the rows at hand would give a wrong result that looks right.
     * Resolves to null when the query cannot be run that way.
     */
    requery?: (filters: ColumnFilter[], sort: ResultSort | null, offset?: number) => Promise<QueryResult | null>
    hasMore?: boolean
    loadingMore?: boolean
    onloadmore?: () => void
  }

  let {
    meta, data, rows, durationMs, compact = false, requery,
    hasMore = false, loadingMore = false, onloadmore,
  }: Props = $props()

  const COLUMNS_MENU_WIDTH = 224
  const COLUMNS_MENU_PAD = 8
  const COLUMNS_MENU_GAP = 6

  let sort = $state<ResultSort | null>(null)
  let filters = $state<ColumnFilter[]>([])
  let search = $state('')
  let selectedCells = $state(0)
  let hiddenColumns = $state<Set<string>>(new Set())
  let columnsMenu = $state<{ left: number; top: number } | null>(null)
  let columnsMenuEl = $state<HTMLDivElement | undefined>(undefined)
  let columnsTriggerWrap = $state<HTMLSpanElement | undefined>(undefined)

  const schemaKey = $derived(meta.map((c) => `${c.name}\u0000${c.type}`).join('\u0001'))

  // A new result schema has different columns; stale sort, filters, and column
  // visibility would point at names that no longer exist. Appending rows keeps
  // the same `schemaKey` so state survives pagination.
  $effect(() => {
    void schemaKey
    sort = null
    filters = []
    search = ''
    hiddenColumns = compact ? new Set() : resolveDefaultHiddenColumns(meta, getUiConfig().hiddenColumns)
    columnsMenu = null
  })

  // Rows sorted and filtered by the engine, when `requery` is in use.
  let engine = $state.raw<{ data: unknown[][]; rows: DataRow[]; truncated: boolean } | null>(null)
  let engineBusy = $state(false)
  let engineLoadingMore = $state(false)
  let engineGeneration = 0
  /** Set after a failed attempt, so the grid falls back for this result. */
  let engineUnavailable = $state(false)

  $effect(() => {
    void schemaKey
    engine = null
    engineUnavailable = false
    engineLoadingMore = false
  })

  $effect(() => {
    const run = requery
    const activeFilters = filters
    const activeSort = sort
    void schemaKey
    const gen = ++engineGeneration
    engineLoadingMore = false

    if (!run || engineUnavailable || (activeFilters.length === 0 && !activeSort)) {
      engine = null
      engineBusy = false
      return
    }
    let stale = false
    engineBusy = true
    run(activeFilters, activeSort, 0)
      .then((result) => {
        if (stale || gen !== engineGeneration) return
        if (!result || result.error) {
          engineUnavailable = true
          engine = null
          toast.warning(
            result?.error
              ? `Could not filter in DuckDB, showing the loaded rows instead. ${result.error.split('\n')[0]}`
              : 'This query cannot be filtered in DuckDB. Showing the loaded rows instead.',
          )
          return
        }
        engine = { data: resultToGrid(result).data, rows: result.data, truncated: !!result.truncated }
      })
      .catch((error) => {
        if (stale || gen !== engineGeneration) return
        console.error('Engine-side filtering failed:', error)
        engineUnavailable = true
        engine = null
      })
      .finally(() => {
        if (!stale && gen === engineGeneration) engineBusy = false
      })
    return () => {
      stale = true
    }
  })

  const inEngine = $derived(engine !== null)
  const base = $derived(engine?.data ?? data)
  const visibleIndices = $derived(
    meta.map((col, i) => (!hiddenColumns.has(col.name) ? i : -1)).filter((i) => i !== -1),
  )

  const searched = $derived.by(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return base
    return base.filter((row) =>
      visibleIndices.some((i) => {
        const value = row[i]
        return value !== null && value !== undefined && cellText(value).toLowerCase().includes(needle)
      }),
    )
  })
  // Already done by the engine when its rows are shown.
  const filtered = $derived(inEngine ? searched : filterRows(searched, meta, filters))
  const shown = $derived(!inEngine && sort ? sortRows(filtered, meta, sort) : filtered)
  const visibleFiltered = $derived(projectVisibleGrid(meta, filtered, hiddenColumns))
  const visibleShown = $derived(projectVisibleGrid(meta, shown, hiddenColumns))
  const visibleMeta = $derived(visibleShown.meta)
  const narrowed = $derived(inEngine ? filters.length > 0 || search.trim() !== '' : shown.length !== data.length)

  // Enough rows for a faithful picture, few enough to redo on every keystroke
  // in the search box.
  const HEADER_STATS_ROWS = 100_000

  // A summary of the rows in the grid, so it follows search and filters.
  // Sorting does not change it, which is why it reads `filtered`.
  const headerStats = $derived.by(() => {
    if (compact || !getHeaderStats()) return null
    const sample = sampleRows(visibleFiltered.data, HEADER_STATS_ROWS)
    return {
      columns: computeColumnStats(visibleFiltered.meta, sample),
      scope:
        sample.length < visibleFiltered.data.length
          ? `from a sample of ${formatNumber(sample.length)} of ${formatNumber(visibleFiltered.data.length)} rows`
          : `in ${formatNumber(visibleFiltered.data.length)} ${visibleFiltered.data.length === 1 ? 'row' : 'rows'}`,
    }
  })

  async function loadMoreEngine() {
    if (!requery || !engine || !engine.truncated || engineLoadingMore || engineBusy) return
    const gen = engineGeneration
    const offset = engine.rows.length
    engineLoadingMore = true
    try {
      const result = await requery(filters, sort, offset)
      if (gen !== engineGeneration || !engine) return
      if (!result || result.error) {
        engine = { ...engine, truncated: false }
        return
      }
      const nextGrid = resultToGrid(result)
      engine = {
        data: [...engine.data, ...nextGrid.data],
        rows: [...engine.rows, ...result.data],
        truncated: !!result.truncated,
      }
    } catch (error) {
      if (gen !== engineGeneration) return
      console.error('Engine-side pagination failed:', error)
    } finally {
      if (gen === engineGeneration) engineLoadingMore = false
    }
  }

  function handleReachBottom() {
    if (search.trim()) return
    if (inEngine) {
      void loadMoreEngine()
      return
    }
    if (hasMore && !loadingMore && onloadmore) {
      onloadmore()
    }
  }

  function onFilterChange(column: string, filter: ColumnFilter | null) {
    const rest = filters.filter((f) => f.column !== column)
    filters = filter ? [...rest, filter] : rest
  }

  function exportCsv() {
    createTableExporters(engine?.rows ?? rows, {
      getVisibleColumnIds: () => visibleShown.meta.map((c) => c.name),
      getFilteredRows: () => gridToRows(visibleShown.meta, visibleShown.data),
    }).exportToCSV()
  }

  function clearAll() {
    filters = []
    search = ''
  }

  function toggleColumn(name: string) {
    const next = new Set(hiddenColumns)
    if (next.has(name)) {
      next.delete(name)
      hiddenColumns = next
      return
    }
    if (visibleMeta.length <= 1) return
    next.add(name)
    hiddenColumns = next
    if (sort?.column === name) sort = null
    if (filters.some((f) => f.column === name)) {
      filters = filters.filter((f) => f.column !== name)
    }
  }

  function showAllColumns() {
    hiddenColumns = new Set()
  }

  function positionColumnsMenu() {
    const trigger = columnsTriggerWrap?.querySelector('button')
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const height = columnsMenuEl?.getBoundingClientRect().height ?? 240
    const left = Math.round(
      Math.min(
        Math.max(rect.right - COLUMNS_MENU_WIDTH, COLUMNS_MENU_PAD),
        window.innerWidth - COLUMNS_MENU_WIDTH - COLUMNS_MENU_PAD,
      ),
    )
    const top = Math.round(Math.max(COLUMNS_MENU_PAD, rect.top - COLUMNS_MENU_GAP - height))
    columnsMenu = { left, top }
  }

  async function toggleColumnsMenu() {
    if (columnsMenu) {
      columnsMenu = null
      return
    }
    columnsMenu = { left: 0, top: 0 }
    positionColumnsMenu()
    await tick()
    positionColumnsMenu()
  }

  function onWindowPointerDown(e: PointerEvent) {
    if (!columnsMenu) return
    const target = e.target as Node | null
    if (target && (columnsMenuEl?.contains(target) || columnsTriggerWrap?.contains(target))) return
    columnsMenu = null
  }

  function onWindowKeydown(e: KeyboardEvent) {
    if (columnsMenu && e.key === 'Escape') {
      e.preventDefault()
      columnsMenu = null
      columnsTriggerWrap?.querySelector('button')?.focus()
    }
  }
</script>

<svelte:window
  onpointerdown={onWindowPointerDown}
  onkeydown={onWindowKeydown}
  onresize={() => columnsMenu && positionColumnsMenu()}
/>

<div class="flex h-full min-h-0 flex-col">
  {#if engineBusy || loadingMore || engineLoadingMore}
    <div class="h-0.5 w-full shrink-0 overflow-hidden bg-surface-2">
      <div class="animate-query-sweep h-full w-1/4 bg-accent"></div>
    </div>
  {/if}
  <VirtualTable
    meta={visibleShown.meta}
    data={visibleShown.data}
    sortColumn={sort?.column ?? ''}
    sortDir={sort?.dir ?? 'asc'}
    onsort={(column) => (sort = cycleSort(sort, column))}
    {filters}
    onfilterchange={onFilterChange}
    onselectionchange={(count) => (selectedCells = count)}
    onexport={compact ? undefined : exportCsv}
    onreachbottom={handleReachBottom}
    stats={headerStats?.columns}
    statsScope={headerStats?.scope}
  />

  <!-- One line at any width: in a narrow pane it scrolls sideways. -->
  <div class="flex h-8 shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-t border-edge-subtle bg-sidebar px-2 text-xs text-fg-3 [scrollbar-width:none] [&>*]:shrink-0">
    <span class="tabular-nums">
      {#if inEngine}
        <span class="text-fg">{formatNumber(shown.length)}</span>{engine?.truncated ? '+' : ''} {shown.length === 1 ? 'row' : 'rows'}
      {:else if narrowed}
        <span class="text-fg">{formatNumber(shown.length)}</span> of {formatNumber(data.length)} rows
      {:else}
        <span class="text-fg">{formatNumber(data.length)}</span> {data.length === 1 ? 'row' : 'rows'}
      {/if}
    </span>
    {#if loadingMore || engineLoadingMore}
      <span class="inline-flex items-center gap-1 text-fg-3">
        <Spinner size="sm" />
        Loading more...
      </span>
    {/if}
    <span class="text-fg-4">·</span>
    <span>
      {hiddenColumns.size > 0 ? `${visibleMeta.length} of ${meta.length}` : meta.length} {meta.length === 1 ? 'column' : 'columns'}
    </span>
    {#if durationMs !== undefined}
      <span class="text-fg-4">·</span>
      <span class="tabular-nums">{formatQueryTime(durationMs)}</span>
    {/if}

    {#if inEngine}
      <span class="text-fg-4">·</span>
      <span class="inline-flex items-center gap-1 text-accent" title="This result was cut at the row limit, so sorting and filtering ran in DuckDB over the whole answer.">
        <Database size={12} />
        over the full result
      </span>
    {/if}

    {#if selectedCells > 0}
      <span class="text-fg-4">·</span>
      <span class="tabular-nums text-accent">
        {formatNumber(selectedCells)} {selectedCells === 1 ? 'cell' : 'cells'} selected
      </span>
    {/if}

    {#if narrowed}
      <Button size="xs" variant="ghost" onclick={clearAll} title="Clear search and filters">
        <FilterX size={13} />
        Clear
      </Button>
    {/if}

    {#if !compact}
      <div class="ml-auto flex items-center gap-1">
        <div class="relative">
          <Search size={12} class="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-fg-4" />
          <input
            class="ds-input-sm h-6 w-44 pl-6 pr-6"
            type="text"
            placeholder="Search rows"
            aria-label="Search rows"
            bind:value={search}
          />
          {#if search}
            <button class="absolute right-1 top-1/2 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-sm text-fg-4 hover:text-fg" onclick={() => (search = '')} aria-label="Clear search">
              <X size={11} />
            </button>
          {/if}
        </div>
        {#if meta.length > 1}
          <span bind:this={columnsTriggerWrap} class="inline-flex">
            <Button
              size="xs"
              variant="ghost"
              aria-pressed={hiddenColumns.size > 0}
              aria-expanded={columnsMenu !== null}
              class={hiddenColumns.size > 0 ? 'text-accent' : ''}
              onclick={toggleColumnsMenu}
              title="Show or hide columns"
            >
              <Columns3 size={13} />
              Columns
            </Button>
          </span>
        {/if}
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={getFormatNumbers()}
          class={getFormatNumbers() ? 'text-accent' : ''}
          onclick={toggleFormatNumbers}
          title="Thousands separators in numbers"
        >
          <Hash size={13} />
          1,000
        </Button>
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={getHeaderStats()}
          class={getHeaderStats() ? 'text-accent' : ''}
          onclick={toggleHeaderStats}
          title="A summary under each column name: distribution, distinct values, nulls"
        >
          <ChartNoAxesColumn size={13} />
          Column stats
        </Button>
        <ExportMenu
          rows={engine?.rows ?? rows}
          visibleColumns={visibleShown.meta.map((c) => c.name)}
          filteredRows={() => gridToRows(visibleShown.meta, visibleShown.data)}
        />
      </div>
    {/if}
  </div>
</div>

{#if columnsMenu}
  <div
    bind:this={columnsMenuEl}
    class="surface-card fixed z-[96] flex max-h-72 flex-col rounded-md py-1.5 text-xs"
    style="left:{columnsMenu.left}px;top:{columnsMenu.top}px;width:{COLUMNS_MENU_WIDTH}px"
    role="dialog"
    aria-label="Visible columns"
  >
    <div class="flex items-center justify-between border-b border-edge-subtle px-2.5 pb-1.5">
      <span class="text-[11px] font-medium text-fg-2">Columns</span>
      {#if hiddenColumns.size > 0}
        <button
          type="button"
          class="text-[11px] text-accent hover:underline"
          onclick={showAllColumns}
        >
          Show all
        </button>
      {/if}
    </div>
    <div class="min-h-0 flex-1 overflow-auto py-1">
      {#each meta as col (col.name)}
        {@const visible = !hiddenColumns.has(col.name)}
        {@const lastVisible = visible && visibleMeta.length <= 1}
        <label class="flex cursor-pointer items-center gap-2 px-2.5 py-1 text-fg-2 hover:bg-hover hover:text-fg {lastVisible ? 'cursor-not-allowed opacity-60' : ''}">
          <input
            type="checkbox"
            class="ds-checkbox"
            checked={visible}
            disabled={lastVisible}
            onchange={() => toggleColumn(col.name)}
          />
          <span class="min-w-0 flex-1 truncate">{col.name}</span>
        </label>
      {/each}
    </div>
  </div>
{/if}
