import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Diff,
  Filter,
  GitCompare,
  Info,
  Loader2,
  Moon,
  Network,
  PanelLeft,
  Search,
  Sun,
  Type,
  X,
} from 'lucide-react'
import React, { useMemo } from 'react'
import { useAppStore } from '../store/useAppStore'
import { useCanvasStore } from '../store/useCanvasStore'

interface TopBarProps {
  compareSummary?: { added: number; modified: number; repealed: number } | null
}

export const TopBar: React.FC<TopBarProps> = ({ compareSummary }) => {
  const bundle = useAppStore((s) => s.bundle)
  const historyLoading = useAppStore((s) => s.historyLoading)
  const activeVersionId = useAppStore((s) => s.activeVersionId)
  const compareVersionId = useAppStore((s) => s.compareVersionId)
  const compareChangedOnly = useAppStore((s) => s.compareChangedOnly)
  const tocOpen = useAppStore((s) => s.tocOpen)
  const showBlameGutter = useAppStore((s) => s.showBlameGutter)
  const showInlineDiffInVersion = useAppStore((s) => s.showInlineDiffInVersion)
  const theme = useAppStore((s) => s.theme)
  const fontStyle = useAppStore((s) => s.fontStyle)
  const viewMode = useAppStore((s) => s.viewMode)
  const canvasCardCount = useCanvasStore((s) => s.cards.length)

  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen)
  const setMetadataOpen = useAppStore((s) => s.setMetadataOpen)
  const stepVersion = useAppStore((s) => s.stepVersion)
  const setCompareVersion = useAppStore((s) => s.setCompareVersion)
  const toggleCompareChangedOnly = useAppStore((s) => s.toggleCompareChangedOnly)
  const toggleToc = useAppStore((s) => s.toggleToc)
  const toggleBlameGutter = useAppStore((s) => s.toggleBlameGutter)
  const toggleInlineDiffInVersion = useAppStore((s) => s.toggleInlineDiffInVersion)
  const toggleTheme = useAppStore((s) => s.toggleTheme)
  const toggleFontStyle = useAppStore((s) => s.toggleFontStyle)
  const setViewMode = useAppStore((s) => s.setViewMode)

  const { activeIdx, activeVer, compareVer, orderedPair } = useMemo(() => {
    if (!bundle) {
      return { activeIdx: -1, activeVer: null, compareVer: null, orderedPair: null }
    }
    const aIdx = bundle.versions.findIndex((v) => v.versionId === activeVersionId)
    const cIdx = compareVersionId
      ? bundle.versions.findIndex((v) => v.versionId === compareVersionId)
      : -1
    const aVer = aIdx >= 0 ? bundle.versions[aIdx] : null
    const cVer = cIdx >= 0 ? bundle.versions[cIdx] : null
    let pair: [typeof aVer, typeof cVer] | null = null
    if (aVer && cVer) {
      pair = aIdx <= cIdx ? [aVer, cVer] : [cVer, aVer]
    }
    return { activeIdx: aIdx, activeVer: aVer, compareVer: cVer, orderedPair: pair }
  }, [bundle, activeVersionId, compareVersionId])

  const totalVersions = bundle?.versions.length ?? 0

  return (
    <header
      id="top-ide-bar"
      className="h-12 shrink-0 flex items-center justify-between gap-3 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] select-none z-30"
    >
      {/* Left: Brand & Act Switcher (Cmd+K) */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          id="toggle-toc-btn"
          onClick={toggleToc}
          className={`p-1.5 rounded transition-colors cursor-pointer ${
            tocOpen
              ? 'bg-[var(--bg-hover)] text-[var(--ink-primary)]'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]'
          }`}
          title="Sisällysluettelo"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="hidden sm:flex items-center gap-1.5 pr-1">
          <BookOpen className="w-4 h-4 text-[var(--accent)]" />
          <span className="font-mono-code text-[11px] font-semibold tracking-[0.08em] uppercase text-[var(--ink-muted)]">
            Finlex
          </span>
        </div>

        <button
          type="button"
          id="open-command-palette-btn"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex items-center gap-2 min-w-0 max-w-[340px] md:max-w-[420px] px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          title="Vaihda säädöstä tai hyppää pykälään (Cmd+K)"
        >
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          {bundle ? (
            <span className="flex items-center gap-1.5 min-w-0 text-xs">
              <span className="font-mono-code font-semibold text-[var(--accent-ink)] shrink-0">
                {bundle.docNumber || bundle.workId}
              </span>
              <span className="truncate font-medium text-[var(--ink-primary)]">
                {bundle.title}
              </span>
            </span>
          ) : (
            <span className="text-xs text-[var(--ink-muted)]">Hae säädöstä…</span>
          )}
          <kbd className="kbd-key shrink-0 ml-auto">⌘K</kbd>
        </button>

        {bundle && (
          <span
            className={`hidden lg:inline-flex items-center px-1.5 py-0.5 rounded font-mono-code text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
              bundle.isInForce
                ? 'bg-[var(--diff-ins-bg)] text-[var(--diff-ins-ink)]'
                : 'bg-[var(--diff-del-bg)] text-[var(--diff-del-ink)]'
            }`}
          >
            {bundle.isInForce ? 'Voimassa' : 'Kumottu'}
          </span>
        )}
      </div>

      {/* Center: Version Stepper OR Compare Banner */}
      {bundle && orderedPair && compareVer ? (
        <div
          id="compare-mode-pill"
          className="flex items-center gap-2 px-2.5 py-1 rounded-md border border-[var(--diff-mod-bar)]/50 bg-[var(--diff-mod-bg)]/60 text-xs"
        >
          <GitCompare className="w-3.5 h-3.5 text-[var(--diff-mod-ink)] shrink-0" />
          <span className="font-mono-code font-semibold text-[var(--ink-primary)] whitespace-nowrap">
            {orderedPair[0]?.amendingActLabel ?? orderedPair[0]?.versionId}
            <span className="mx-1.5 text-[var(--ink-muted)]">↔</span>
            {orderedPair[1]?.amendingActLabel ?? orderedPair[1]?.versionId}
          </span>

          {compareSummary && (
            <span className="hidden xl:inline-flex items-center gap-1.5 font-mono-code text-[11px] pl-1 border-l border-[var(--border-strong)]">
              <span style={{ color: 'var(--diff-ins-ink)' }}>+{compareSummary.added}</span>
              <span style={{ color: 'var(--diff-mod-ink)' }}>~{compareSummary.modified}</span>
              <span style={{ color: 'var(--diff-del-ink)' }}>−{compareSummary.repealed}</span>
            </span>
          )}

          <button
            type="button"
            id="compare-changed-only-btn"
            onClick={toggleCompareChangedOnly}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
              compareChangedOnly
                ? 'bg-[var(--ink-primary)] text-[var(--bg-surface)] border-transparent'
                : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Filter className="w-3 h-3" />
            <span>Vain muutokset</span>
          </button>

          <button
            type="button"
            id="exit-compare-btn"
            onClick={() => setCompareVersion(null)}
            className="p-0.5 rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
            title="Poistu vertailutilasta"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        bundle &&
        activeVer && (
          <div className="hidden md:flex items-center gap-1">
            <button
              type="button"
              id="prev-version-btn"
              onClick={() => stepVersion(-1)}
              disabled={activeIdx <= 0}
              className="p-1 rounded border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              title="Edellinen versio (Alt+←)"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            <div className="flex items-center gap-2 px-2.5 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-xs">
              <span className="font-mono-code font-semibold text-[var(--ink-primary)]">
                {activeVer.amendingActLabel ?? activeVer.versionId}
              </span>
              <span className="font-mono-code text-[11px] text-[var(--ink-muted)]">
                {activeVer.dateEntryIntoForce ?? activeVer.dateConsolidated}
              </span>
              <span className="font-mono-code text-[10px] text-[var(--ink-faint)]">
                {activeIdx + 1}/{totalVersions}
              </span>
            </div>

            <button
              type="button"
              id="next-version-btn"
              onClick={() => stepVersion(1)}
              disabled={activeIdx >= totalVersions - 1}
              className="p-1 rounded border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              title="Seuraava versio (Alt+→)"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              id="toggle-inline-diff-btn"
              onClick={toggleInlineDiffInVersion}
              className={`ml-1 inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                showInlineDiffInVersion
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[var(--accent)]/40'
                  : 'bg-[var(--bg-surface)] text-[var(--ink-muted)] border-[var(--border-subtle)] hover:text-[var(--ink-primary)]'
              }`}
              title="Korosta tässä versiossa tehdyt muutokset suoraan tekstissä"
            >
              <Diff className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Muutokset</span>
            </button>

            {historyLoading && (
              <span
                id="history-loading-badge"
                className="ml-1 inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-mono-code bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                title="Haetaan ja kootaan kaikkien versioiden tekstimuutoshistoriaa Finlexistä"
              >
                <Loader2 className="w-3 h-3 animate-spin" />
                <span className="hidden lg:inline">Kootaan historiaa…</span>
              </span>
            )}
          </div>
        )
      )}

      {/* Right: View Mode Switcher, Reader Preferences & Metadata */}
      <div className="flex items-center gap-1 shrink-0">
        {bundle && (
          <div
            id="view-mode-switcher"
            className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-0.5 mr-1"
          >
            <button
              type="button"
              id="mode-reader-btn"
              onClick={() => setViewMode('reader')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                viewMode === 'reader'
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
              title="Lukijanäkymä"
            >
              <BookOpen className="w-3 h-3" />
              <span>Lukija</span>
            </button>
            <button
              type="button"
              id="mode-canvas-btn"
              onClick={() => setViewMode('canvas')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                viewMode === 'canvas'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-xs'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
              title="Avaruuskangas (Phase 3 Spatial Canvas)"
            >
              <Network className="w-3 h-3" />
              <span>Kangas</span>
              {canvasCardCount > 0 && (
                <span className="font-mono-code text-[10px] px-1 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                  {canvasCardCount}
                </span>
              )}
            </button>
          </div>
        )}

        <button
          type="button"
          id="toggle-blame-btn"
          onClick={toggleBlameGutter}
          className={`p-1.5 rounded transition-colors cursor-pointer ${
            showBlameGutter
              ? 'bg-[var(--bg-hover)] text-[var(--ink-primary)]'
              : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]'
          }`}
          title="Näytä/piilota blame-marginaali"
        >
          <Columns3 className="w-4 h-4" />
        </button>

        <button
          type="button"
          id="toggle-font-btn"
          onClick={toggleFontStyle}
          className="p-1.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          title={fontStyle === 'serif' ? 'Vaihda sans-serif-fonttiin' : 'Vaihda serif-fonttiin'}
        >
          <Type className="w-4 h-4" />
        </button>

        <button
          type="button"
          id="toggle-theme-btn"
          onClick={toggleTheme}
          className="p-1.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          title={theme === 'light' ? 'Tumma tila' : 'Vaalea tila'}
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>

        {bundle && (
          <button
            type="button"
            id="open-metadata-btn"
            onClick={() => setMetadataOpen(true)}
            className="p-1.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            title="Säädöksen metatiedot (ELI, HE-linkit, oikaisut)"
          >
            <Info className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  )
}
