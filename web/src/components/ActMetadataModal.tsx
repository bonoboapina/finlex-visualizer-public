import { Database, ExternalLink, FileWarning, Scale, Trash2, X } from 'lucide-react'
import React, { useEffect, useState } from 'react'
import {
  type BrowserCacheStats,
  clearAllLocalCaches,
  fetchCacheStats,
  getMediaUrl,
} from '../lib/dataLoader'
import { parseAknHref } from '../lib/diffHelpers'
import { useAppStore } from '../store/useAppStore'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export const ActMetadataModal: React.FC = () => {
  const open = useAppStore((s) => s.metadataOpen)
  const bundle = useAppStore((s) => s.bundle)
  const activeVersionId = useAppStore((s) => s.activeVersionId)
  const setMetadataOpen = useAppStore((s) => s.setMetadataOpen)

  const [cacheStats, setCacheStats] = useState<BrowserCacheStats | null>(null)
  const [clearing, setClearing] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    fetchCacheStats()
      .then((st) => {
        if (!cancelled) setCacheStats(st)
      })
      .catch(() => {
        // Non-fatal
      })
    return () => {
      cancelled = true
    }
  }, [open])

  if (!open || !bundle) return null
  const m = bundle.metadata
  const activeFolder =
    bundle.versions.find((v) => v.versionId === activeVersionId)?.folderName ??
    bundle.versions[bundle.versions.length - 1]?.folderName ??
    'fin@'

  const handleClearCache = async () => {
    setClearing(true)
    try {
      await clearAllLocalCaches()
      const next = await fetchCacheStats()
      setCacheStats(next)
    } finally {
      setClearing(false)
    }
  }

  return (
    <div
      id="metadata-modal-overlay"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]"
      onClick={() => setMetadataOpen(false)}
    >
      <div
        id="metadata-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[580px] max-h-[82vh] flex flex-col rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[var(--ink-primary)] truncate">
                {bundle.title}
              </div>
              <div className="font-mono-code text-[11px] text-[var(--ink-muted)]">
                {bundle.docNumber} · workId {bundle.workId}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMetadataOpen(false)}
            className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 m-0">
            <div className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
              <dt className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
                Voimassaolo
              </dt>
              <dd className="m-0 mt-0.5 font-medium text-[var(--ink-primary)]">
                {bundle.isInForce ? 'Voimassa' : 'Kumottu'}
                {m.entryIntoForce ? ` (voimaan ${m.entryIntoForce})` : ''}
              </dd>
            </div>
            <div className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
              <dt className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
                Hallinnonala / Tyyppi
              </dt>
              <dd className="m-0 mt-0.5 font-medium text-[var(--ink-primary)]">
                {[m.administrativeBranch, m.typeStatute].filter(Boolean).join(' · ') || '—'}
              </dd>
            </div>
            <div className="sm:col-span-2 p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
              <dt className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
                ELI-tunniste
              </dt>
              <dd className="m-0 mt-0.5 font-mono-code text-[11px] text-[var(--accent-ink)] break-all">
                {bundle.eliUri || '—'}
              </dd>
            </div>
          </dl>

          {cacheStats && (
            <div
              id="browser-cache-stats-banner"
              className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 text-[var(--ink-secondary)] min-w-0">
                <Database className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                <span>
                  Selainvälimuisti ({cacheStats.storageBackend === 'indexeddb' ? 'IndexedDB' : 'muisti'}):{' '}
                  <strong className="font-mono-code text-[var(--ink-primary)]">
                    {cacheStats.cachedActs} säädöstä ({formatBytes(cacheStats.totalCacheBytes)})
                  </strong>
                  {' · '}
                  <span className="font-mono-code text-[10.5px] text-[var(--ink-faint)]">
                    PDF/kuvat: suoraan Finlexistä (0 B)
                  </span>
                </span>
              </div>
              <button
                type="button"
                id="clear-browser-cache-btn"
                onClick={() => void handleClearCache()}
                disabled={clearing}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--diff-del-ink)] hover:border-[var(--diff-del-bar)]/50 cursor-pointer disabled:opacity-50 shrink-0"
                title="Tyhjennä selainvälimuisti"
              >
                <Trash2 className="w-3 h-3" />
                <span>{clearing ? 'Tyhjennetään…' : 'Tyhjennä'}</span>
              </button>
            </div>
          )}

          {m.keywords.length > 0 && (
            <div>
              <div className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mb-1.5">
                Asiasanat
              </div>
              <div className="flex flex-wrap gap-1.5">
                {m.keywords.map((kw) => (
                  <span
                    key={kw}
                    className="px-2 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--ink-secondary)]"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            </div>
          )}

          {m.pendingProposals.length > 0 && (
            <div>
              <div className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mb-1.5">
                Vireillä olevat hallituksen esitykset (HE)
              </div>
              <ul className="m-0 pl-0 list-none space-y-1">
                {m.pendingProposals.map((p, i) => {
                  const parsed = parseAknHref(p.href)
                  const resolvedHref = parsed.finlexUrl ?? p.href
                  return (
                    <li key={i}>
                      <a
                        href={resolvedHref}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline"
                      >
                        <span>{p.label || parsed.docNumber || p.href}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {m.repeals.length > 0 && (
            <div>
              <div className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mb-1">
                Kumoaa
              </div>
              <div className="text-[var(--ink-secondary)]">{m.repeals.join(', ')}</div>
            </div>
          )}

          {m.repealedBy.length > 0 && (
            <div>
              <div className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--diff-del-ink)] mb-1">
                Kumottu säädöksellä
              </div>
              <div className="text-[var(--ink-secondary)]">{m.repealedBy.join(', ')}</div>
            </div>
          )}

          {m.corrigenda.length > 0 && (
            <div>
              <div className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mb-1.5 flex items-center gap-1">
                <FileWarning className="w-3.5 h-3.5" />
                <span>Oikaisulehdet (PDF — suoraan Finlexistä)</span>
              </div>
              <ul className="m-0 pl-0 list-none space-y-1">
                {m.corrigenda.map((c, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className="font-mono-code text-[11px] text-[var(--ink-muted)]">
                      {c.date}
                    </span>
                    <a
                      href={getMediaUrl(bundle.workId, c.href, activeFolder)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline"
                    >
                      <span>{c.ref || c.href}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {m.editorialNotes.length > 0 && (
            <div>
              <div className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mb-1">
                Toimitukselliset huomautukset
              </div>
              <ul className="m-0 pl-4 space-y-1 text-[var(--ink-secondary)]">
                {m.editorialNotes.map((note, i) => (
                  <li key={i}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
