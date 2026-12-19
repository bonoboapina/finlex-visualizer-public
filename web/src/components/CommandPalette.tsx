import {
  BookText,
  ExternalLink,
  FileSearch,
  GitCommitHorizontal,
  Hash,
  Network,
  Search,
  X,
} from 'lucide-react'
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { RenderRow } from '../lib/astHelpers'
import { useAppStore } from '../store/useAppStore'
import { useCanvasStore } from '../store/useCanvasStore'
import type { CatalogEntry } from '../types/schema'

interface CommandPaletteProps {
  rows: RenderRow[]
}

type SearchTab = 'acts' | 'sections'

interface IndexedEntry {
  entry: CatalogEntry
  workIdLower: string
  docNumberLower: string
  titleLower: string
  haystack: string
}

const DIRECT_DOC_NUM_RE = /^(\d{1,5}(?:-\d{1,4})?)\/(\d{4})$/
const DIRECT_WORK_ID_RE = /^(\d{4})\/(\d{1,5}(?:-\d{1,4})?)$/

function parseDirectFinlexUrl(raw: string): { label: string; url: string } | null {
  const trimmed = raw.trim()
  const m1 = DIRECT_WORK_ID_RE.exec(trimmed)
  if (m1) {
    return {
      label: `${m1[2]}/${m1[1]}`,
      url: `https://finlex.fi/fi/lainsaadanto/${m1[1]}/${m1[2]}`,
    }
  }
  const m2 = DIRECT_DOC_NUM_RE.exec(trimmed)
  if (m2) {
    return {
      label: `${m2[1]}/${m2[2]}`,
      url: `https://finlex.fi/fi/lainsaadanto/${m2[2]}/${m2[1]}`,
    }
  }
  return null
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ rows }) => {
  const open = useAppStore((s) => s.commandPaletteOpen)
  const catalog = useAppStore((s) => s.catalog)
  const activeWorkId = useAppStore((s) => s.activeWorkId)
  const bundle = useAppStore((s) => s.bundle)
  const viewMode = useAppStore((s) => s.viewMode)
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen)
  const selectAct = useAppStore((s) => s.selectAct)
  const requestScrollToNode = useAppStore((s) => s.requestScrollToNode)
  const spawnStatuteRefCard = useCanvasStore((s) => s.spawnStatuteRefCard)

  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<SearchTab>('acts')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const deferredQuery = useDeferredValue(query)

  const closePalette = () => {
    setQuery('')
    setSelectedIndex(0)
    setCommandPaletteOpen(false)
  }

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  // Auto-switch to section jump when query starts with § or #
  const effectiveTab: SearchTab =
    deferredQuery.startsWith('§') || deferredQuery.startsWith('#') ? 'sections' : tab
  const cleanedQuery = deferredQuery.replace(/^[§#]\s*/, '').trim().toLowerCase()

  // Pre-sort and precompute lowercase search strings once per catalog update
  const indexedCatalog = useMemo<IndexedEntry[]>(() => {
    const sorted = [...catalog].sort(
      (a, b) => b.versionCount - a.versionCount || b.amendmentCount - a.amendmentCount,
    )
    return sorted.map((entry) => ({
      entry,
      workIdLower: entry.workId.toLowerCase(),
      docNumberLower: entry.docNumber.toLowerCase(),
      titleLower: entry.title.toLowerCase(),
      haystack: [
        entry.workId,
        entry.docNumber,
        entry.title,
        entry.administrativeBranch ?? '',
        entry.keywords.join(' '),
      ]
        .join(' ')
        .toLowerCase(),
    }))
  }, [catalog])

  const actResults = useMemo(() => {
    if (!cleanedQuery) return indexedCatalog.slice(0, 50).map((i) => i.entry)

    const terms = cleanedQuery.split(/\s+/).filter(Boolean)
    const exactMatches: CatalogEntry[] = []
    const prefixMatches: CatalogEntry[] = []
    const generalMatches: CatalogEntry[] = []

    for (const item of indexedCatalog) {
      if (!terms.every((t) => item.haystack.includes(t))) continue
      if (
        item.workIdLower === cleanedQuery ||
        item.docNumberLower === cleanedQuery ||
        item.titleLower === cleanedQuery
      ) {
        exactMatches.push(item.entry)
      } else if (
        item.workIdLower.startsWith(cleanedQuery) ||
        item.docNumberLower.startsWith(cleanedQuery) ||
        item.titleLower.startsWith(cleanedQuery)
      ) {
        prefixMatches.push(item.entry)
      } else {
        generalMatches.push(item.entry)
      }
      if (exactMatches.length + prefixMatches.length + generalMatches.length >= 60) break
    }

    return [...exactMatches, ...prefixMatches, ...generalMatches].slice(0, 40)
  }, [indexedCatalog, cleanedQuery])

  const sectionResults = useMemo(() => {
    const candidates = rows.filter(
      (r) =>
        r.kind === 'node' &&
        (r.nodeType === 'chapter' ||
          r.nodeType === 'section' ||
          r.nodeType === 'part' ||
          r.nodeType === 'attachment'),
    )
    if (!cleanedQuery) return candidates.slice(0, 40)
    const terms = cleanedQuery.split(/\s+/).filter(Boolean)
    return candidates
      .filter((r) => {
        const hay = [
          r.revision?.num ?? '',
          r.revision?.heading ?? '',
          r.canonicalId,
          r.shortLabel,
        ]
          .join(' ')
          .toLowerCase()
        return terms.every((t) => hay.includes(t))
      })
      .slice(0, 50)
  }, [rows, cleanedQuery])

  const resultCount = effectiveTab === 'acts' ? actResults.length : sectionResults.length
  const clampedSelectedIndex = Math.min(selectedIndex, Math.max(0, resultCount - 1))
  const directFinlexLink =
    effectiveTab === 'acts' && cleanedQuery ? parseDirectFinlexUrl(cleanedQuery) : null

  if (!open) return null

  const openActTarget = (target: CatalogEntry, forceReader = false) => {
    closePalette()
    if (viewMode === 'canvas' && !forceReader) {
      spawnStatuteRefCard({
        workId: target.workId,
        title: target.title,
        docNumber: target.docNumber,
        edgeLabel: target.docNumber || target.workId,
      })
      return
    }
    void selectAct(target.workId)
  }

  const executeSelection = (idx: number) => {
    if (effectiveTab === 'acts') {
      const target = actResults[idx]
      if (target) openActTarget(target)
    } else {
      const target = sectionResults[idx]
      if (target) {
        closePalette()
        requestScrollToNode(target.canonicalId)
      }
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closePalette()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelectedIndex((prev) => (resultCount > 0 ? (prev + 1) % resultCount : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelectedIndex((prev) =>
        resultCount > 0 ? (prev - 1 + resultCount) % resultCount : 0,
      )
    } else if (e.key === 'Enter') {
      e.preventDefault()
      executeSelection(clampedSelectedIndex)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      setTab((t) => (t === 'acts' ? 'sections' : 'acts'))
      setSelectedIndex(0)
    }
  }

  return (
    <div
      id="command-palette-overlay"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-black/40 backdrop-blur-[2px]"
      onClick={closePalette}
    >
      <div
        id="command-palette-modal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="w-full max-w-[660px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
      >
        {/* Search Input */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelectedIndex(0)
            }}
            placeholder={
              effectiveTab === 'acts'
                ? 'Hae säädöstä (esim. Tieliikennelaki, 729/2018, rikoslaki)…'
                : `Hyppää pykälään (${bundle?.docNumber ?? ''}, esim. 15 § tai 2 luku)…`
            }
            className="flex-1 bg-transparent border-0 outline-none text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-faint)]"
          />
          <button
            type="button"
            onClick={closePalette}
            className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex items-center justify-between px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-xs">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setTab('acts')
                setSelectedIndex(0)
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                effectiveTab === 'acts'
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <BookText className="w-3.5 h-3.5" />
              <span>Säädökset ({catalog.length})</span>
            </button>
            {bundle && (
              <button
                type="button"
                onClick={() => {
                  setTab('sections')
                  setSelectedIndex(0)
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                  effectiveTab === 'sections'
                    ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Hash className="w-3.5 h-3.5" />
                <span>Pykälät tässä laissa</span>
              </button>
            )}
          </div>
          <span className="font-mono-code text-[10px] text-[var(--ink-faint)]">
            {viewMode === 'canvas' && effectiveTab === 'acts'
              ? '↵ lisää kankaalle · Tab vaihda'
              : 'Tab vaihda · ↑↓ valitse · ↵ avaa'}
          </span>
        </div>

        {/* Results */}
        <div className="max-h-[420px] overflow-y-auto py-1.5">
          {effectiveTab === 'acts' ? (
            actResults.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-[var(--ink-muted)] space-y-2.5">
                <p className="m-0">
                  Ei hakutuloksia {catalog.length} keskeisimmän staattisen säädöksen kokoelmassa.
                </p>
                <a
                  href={
                    directFinlexLink?.url ??
                    `https://www.finlex.fi/fi/lainsaadanto`
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] no-underline"
                >
                  <span>
                    {directFinlexLink
                      ? `Avaa ${directFinlexLink.label} Finlex.fi:ssä`
                      : 'Hae Finlex.fi-palvelussa'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            ) : (
              <>
                {actResults.map((entry, idx) => {
                  const isSelected = idx === clampedSelectedIndex
                  const isCurrent = entry.workId === activeWorkId
                  return (
                    <div
                      key={entry.workId}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => openActTarget(entry)}
                      role="button"
                      tabIndex={-1}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                        isSelected ? 'bg-[var(--bg-scoped)]' : 'hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-code text-xs font-semibold text-[var(--accent-ink)] shrink-0">
                            {entry.docNumber || entry.workId}
                          </span>
                          <span className="text-sm font-medium text-[var(--ink-primary)] truncate">
                            {entry.title}
                          </span>
                          {isCurrent && (
                            <span className="font-mono-code text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] shrink-0">
                              Auki
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[var(--ink-muted)]">
                          {entry.administrativeBranch && <span>{entry.administrativeBranch}</span>}
                          {entry.keywords.slice(0, 3).map((kw) => (
                            <span
                              key={kw}
                              className="px-1.5 py-0 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[10px]"
                            >
                              {kw}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        {viewMode === 'canvas' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              openActTarget(entry, true)
                            }}
                            className="px-1.5 py-0.5 rounded text-[10px] font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                            title="Avaa lukijassa kankaan sijaan"
                          >
                            Lukija
                          </button>
                        )}
                        {viewMode === 'canvas' && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                            title="Lisää kortiksi kankaalle"
                          >
                            <Network className="w-2.5 h-2.5" />
                            <span>Kangas</span>
                          </span>
                        )}
                        <div className="flex flex-col items-end font-mono-code text-[11px]">
                          <span className="text-[var(--ink-primary)] font-medium">
                            {entry.versionCount} v.
                          </span>
                          {entry.amendmentCount > 0 && (
                            <span className="text-[10px] text-[var(--ink-muted)] inline-flex items-center gap-0.5">
                              <GitCommitHorizontal className="w-3 h-3" />
                              {entry.amendmentCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
                {directFinlexLink &&
                  !actResults.some(
                    (e) =>
                      e.docNumber.toLowerCase() === directFinlexLink.label.toLowerCase() ||
                      e.workId.toLowerCase() === cleanedQuery,
                  ) && (
                    <div className="px-4 py-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs">
                      <span className="text-[var(--ink-muted)]">
                        Säädös {directFinlexLink.label} ei sisälly staattiseen kokoelmaan.
                      </span>
                      <a
                        href={directFinlexLink.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent-ink)] font-medium hover:underline"
                      >
                        <span>Avaa Finlex.fi:ssä</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
              </>
            )
          ) : sectionResults.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-[var(--ink-muted)]">
              Ei vastaavia pykäliä tai lukuja.
            </div>
          ) : (
            sectionResults.map((row, idx) => {
              const isSelected = idx === clampedSelectedIndex
              return (
                <button
                  key={row.canonicalId}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeSelection(idx)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-2 text-left transition-colors cursor-pointer ${
                    isSelected ? 'bg-[var(--bg-scoped)]' : 'hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FileSearch className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
                    <span className="font-mono-code text-xs font-semibold text-[var(--accent-ink)] shrink-0">
                      {row.revision?.num ?? row.shortLabel}
                    </span>
                    <span className="text-sm text-[var(--ink-primary)] truncate">
                      {row.revision?.heading ?? row.canonicalId}
                    </span>
                  </div>
                  <span className="font-mono-code text-[10px] text-[var(--ink-faint)] shrink-0">
                    {row.editCount > 0 ? `${row.editCount} muutosta` : row.nodeType}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
