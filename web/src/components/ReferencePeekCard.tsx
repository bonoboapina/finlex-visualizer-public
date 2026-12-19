import {
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  ExternalLink,
  FileText,
  Loader2,
  Network,
  X,
} from 'lucide-react'
import React, { useEffect, useMemo, useState } from 'react'
import { buildVersionIndexMap, getRevisionAtVersionIndex } from '../lib/astHelpers'
import { loadActBundle } from '../lib/dataLoader'
import { parseAknHref } from '../lib/diffHelpers'
import { useAppStore } from '../store/useAppStore'
import { useCanvasStore } from '../store/useCanvasStore'
import type { ActBundle, ProvisionRevision } from '../types/schema'

function findTargetNodeInBundle(
  targetBundle: ActBundle,
  fragment?: string,
): { canonicalId: string; rev: ProvisionRevision; childPreview: string } | null {
  const latestVer = targetBundle.versions[targetBundle.versions.length - 1]
  if (!latestVer) return null
  const vMap = buildVersionIndexMap(targetBundle)
  const latestIdx = targetBundle.versions.length - 1

  let matchedCid: string | null = null
  if (fragment) {
    if (targetBundle.nodes[fragment]) {
      matchedCid = fragment
    } else {
      // Match suffix e.g. #sec_2 -> chp_1__sec_2
      const suffix = `__${fragment}`
      matchedCid =
        Object.keys(targetBundle.nodes).find((k) => k === fragment || k.endsWith(suffix)) ?? null
    }
  }

  if (!matchedCid) return null
  const tl = targetBundle.nodes[matchedCid]
  const { revision } = getRevisionAtVersionIndex(tl, latestIdx, vMap)
  if (!revision) return null

  const childTexts: string[] = []
  if (revision.text) childTexts.push(revision.text)
  for (const chId of revision.childIds.slice(0, 3)) {
    const chRev = getRevisionAtVersionIndex(targetBundle.nodes[chId], latestIdx, vMap).revision
    if (chRev?.text) childTexts.push(chRev.text)
  }

  return {
    canonicalId: matchedCid,
    rev: revision,
    childPreview: childTexts.join('\n\n'),
  }
}

export const ReferencePeekCard: React.FC = () => {
  const refPeek = useAppStore((s) => s.refPeek)
  const bundle = useAppStore((s) => s.bundle)
  const activeVersionId = useAppStore((s) => s.activeVersionId)
  const catalog = useAppStore((s) => s.catalog)
  const setRefPeek = useAppStore((s) => s.setRefPeek)
  const selectAct = useAppStore((s) => s.selectAct)
  const requestScrollToNode = useAppStore((s) => s.requestScrollToNode)
  const setViewMode = useAppStore((s) => s.setViewMode)
  const ensurePrimaryStatuteCard = useCanvasStore((s) => s.ensurePrimaryStatuteCard)
  const spawnStatuteRefCard = useCanvasStore((s) => s.spawnStatuteRefCard)
  const spawnAnchorCard = useCanvasStore((s) => s.spawnAnchorCard)

  const [remoteState, setRemoteState] = useState<{
    workId: string
    bundle: ActBundle | null
    error: boolean
  }>({ workId: '', bundle: null, error: false })

  const parsed = useMemo(() => (refPeek ? parseAknHref(refPeek.href) : null), [refPeek])

  const catalogMatch = useMemo(() => {
    if (!parsed?.workId) return null
    return catalog.find((c) => c.workId === parsed.workId) ?? null
  }, [parsed, catalog])

  const targetWorkId =
    parsed?.kind === 'statute' && catalogMatch ? catalogMatch.workId : null

  useEffect(() => {
    if (!targetWorkId) return
    if (bundle && targetWorkId === bundle.workId) return

    let cancelled = false
    loadActBundle(targetWorkId)
      .then((b) => {
        if (!cancelled) {
          setRemoteState({ workId: targetWorkId, bundle: b, error: false })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRemoteState({ workId: targetWorkId, bundle: null, error: true })
        }
      })
    return () => {
      cancelled = true
    }
  }, [targetWorkId, bundle])

  if (!refPeek || !parsed) return null

  const isSameBundle = Boolean(bundle && targetWorkId && targetWorkId === bundle.workId)
  const loadingRemote =
    Boolean(targetWorkId) && !isSameBundle && remoteState.workId !== targetWorkId
  const remoteBundle = isSameBundle
    ? bundle
    : targetWorkId && remoteState.workId === targetWorkId
      ? remoteState.bundle
      : null
  const remoteError =
    targetWorkId && remoteState.workId === targetWorkId ? remoteState.error : false

  // Position cleanly near anchor without overflowing viewport
  const cardWidth = 380
  const left = Math.max(
    16,
    Math.min(window.innerWidth - cardWidth - 16, refPeek.anchorRect.left),
  )
  const preferBelow = refPeek.anchorRect.bottom + 240 < window.innerHeight
  const top = preferBelow
    ? refPeek.anchorRect.bottom + 8
    : Math.max(56, refPeek.anchorRect.top - 220)

  // Resolve internal anchor or #entryIntoForce_* directly from current bundle
  let localPreview: { heading?: string; text: string; canonicalId: string } | null = null
  if (
    bundle &&
    (parsed.kind === 'entryIntoForce' || parsed.kind === 'internalAnchor') &&
    parsed.fragment
  ) {
    const vMap = buildVersionIndexMap(bundle)
    const activeIdx = activeVersionId
      ? (vMap.get(activeVersionId) ?? bundle.versions.length - 1)
      : bundle.versions.length - 1
    const directTl = bundle.nodes[parsed.fragment]
    if (directTl) {
      const rev =
        getRevisionAtVersionIndex(directTl, activeIdx, vMap).revision ??
        directTl.revisions[directTl.revisions.length - 1]
      if (rev) {
        const parts: string[] = []
        if (rev.text) parts.push(rev.text)
        for (const chId of rev.childIds.slice(0, 4)) {
          const chRev =
            getRevisionAtVersionIndex(bundle.nodes[chId], activeIdx, vMap).revision ??
            bundle.nodes[chId]?.revisions[bundle.nodes[chId].revisions.length - 1]
          if (chRev?.text) parts.push(chRev.text)
        }
        localPreview = {
          canonicalId: parsed.fragment,
          heading: [rev.num, rev.heading].filter(Boolean).join(' ') || parsed.fragment,
          text: parts.join('\n\n'),
        }
      }
    }
  }

  const remoteTarget =
    remoteBundle && parsed.kind === 'statute'
      ? findTargetNodeInBundle(remoteBundle, parsed.fragment)
      : null

  return (
    <div
      id="reference-peek-card"
      style={{
        top: `${top}px`,
        left: `${left}px`,
        width: `${cardWidth}px`,
        boxShadow: 'var(--shadow-lg)',
      }}
      className="fixed z-50 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
        <div className="flex items-center gap-1.5 min-w-0">
          {parsed.kind === 'entryIntoForce' ? (
            <CalendarClock className="w-3.5 h-3.5 text-[var(--diff-ren-ink)] shrink-0" />
          ) : parsed.kind === 'statute' ? (
            <BookOpen className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          )}
          <span className="text-xs font-semibold text-[var(--ink-primary)] truncate">
            {parsed.kind === 'entryIntoForce'
              ? `Voimaantulosäännös · ${refPeek.label}`
              : parsed.kind === 'statute'
                ? catalogMatch
                  ? `${catalogMatch.docNumber} · ${catalogMatch.title}`
                  : `Säädösviittaus · ${parsed.docNumber ?? refPeek.label}`
                : parsed.kind === 'proposal'
                  ? `Hallituksen esitys · ${parsed.docNumber}`
                  : refPeek.label}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setRefPeek(null)}
          className="p-0.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Body */}
      <div className="p-3 text-xs leading-relaxed text-[var(--ink-secondary)] max-h-[240px] overflow-y-auto">
        {parsed.kind === 'entryIntoForce' || parsed.kind === 'internalAnchor' ? (
          localPreview ? (
            <>
              {localPreview.heading && (
                <div className="font-semibold text-[var(--ink-primary)] mb-1">
                  {localPreview.heading}
                </div>
              )}
              <p className="m-0 whitespace-pre-wrap">{localPreview.text}</p>
            </>
          ) : (
            <p className="m-0 text-[var(--ink-muted)] font-mono-code">
              Ankkuria {parsed.rawHref} ei löytynyt nykyisestä versiosta.
            </p>
          )
        ) : parsed.kind === 'statute' ? (
          catalogMatch ? (
            loadingRemote ? (
              <div className="flex items-center gap-2 py-3 text-[var(--ink-muted)]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Ladataan säädösesikatselua…</span>
              </div>
            ) : remoteTarget ? (
              <>
                <div className="font-mono-code text-[11px] text-[var(--accent-ink)] font-semibold mb-1">
                  {[remoteTarget.rev.num, remoteTarget.rev.heading].filter(Boolean).join(' ') ||
                    remoteTarget.canonicalId}
                </div>
                <p className="m-0 whitespace-pre-wrap line-clamp-6 text-[var(--ink-primary)]">
                  {remoteTarget.childPreview}
                </p>
              </>
            ) : remoteError ? (
              <p className="m-0 text-[var(--ink-muted)]">
                Säädöksen lataaminen epäonnistui.
              </p>
            ) : (
              <div className="space-y-1">
                <div className="font-medium text-[var(--ink-primary)]">{catalogMatch.title}</div>
                <div className="font-mono-code text-[11px] text-[var(--ink-muted)]">
                  {catalogMatch.docNumber} · {catalogMatch.versionCount} versiota ·{' '}
                  {catalogMatch.amendmentCount} muutosta
                </div>
                {catalogMatch.administrativeBranch && (
                  <div className="text-[11px] text-[var(--ink-muted)]">
                    {catalogMatch.administrativeBranch}
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="space-y-1.5">
              <div className="font-mono-code text-[11px] text-[var(--ink-muted)] break-all">
                {parsed.rawHref}
              </div>
              <p className="m-0 text-[var(--ink-muted)]">
                Tämä säädös ei kuulu {catalog.length} keskeisimmän staattisen säädöksen
                kokoelmaan.
              </p>
            </div>
          )
        ) : (
          <div className="font-mono-code text-[11px] text-[var(--ink-muted)] break-all">
            {parsed.rawHref}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[11px]">
        <span className="font-mono-code text-[10px] text-[var(--ink-faint)] truncate">
          {parsed.rawHref}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {localPreview && bundle && (
            <>
              <button
                type="button"
                onClick={() => {
                  const parentId = ensurePrimaryStatuteCard(
                    bundle.workId,
                    bundle.title,
                    bundle.docNumber,
                    activeVersionId ?? undefined,
                  )
                  const directTl = parsed.fragment ? bundle.nodes[parsed.fragment] : undefined
                  const latestRev = directTl?.revisions[directTl.revisions.length - 1]
                  spawnAnchorCard({
                    sourceCardId: parentId,
                    workId: bundle.workId,
                    actTitle: bundle.title,
                    actDocNumber: bundle.docNumber,
                    fragment: parsed.fragment ?? localPreview.canonicalId,
                    heading: localPreview.heading,
                    text: localPreview.text,
                    refs: latestRev?.refs ?? [],
                    edgeLabel: `Voimaantulo ${refPeek.label}`,
                  })
                  setRefPeek(null)
                  setViewMode('canvas')
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--accent-ink)] font-medium cursor-pointer hover:bg-[var(--accent-soft)]"
                title="Avaa korttina kankaalle"
              >
                <Network className="w-3 h-3" />
                <span>Kankaalle</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  requestScrollToNode(localPreview.canonicalId)
                  setRefPeek(null)
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent)] text-white font-medium cursor-pointer hover:opacity-90"
              >
                <span>Siirry kohtaan</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            </>
          )}
          {catalogMatch && (
            <>
              {bundle && (
                <button
                  type="button"
                  onClick={() => {
                    const parentId = ensurePrimaryStatuteCard(
                      bundle.workId,
                      bundle.title,
                      bundle.docNumber,
                      activeVersionId ?? undefined,
                    )
                    spawnStatuteRefCard({
                      sourceCardId: parentId,
                      workId: catalogMatch.workId,
                      title: catalogMatch.title,
                      docNumber: catalogMatch.docNumber,
                      focusCanonicalId: remoteTarget?.canonicalId ?? parsed.fragment,
                      edgeLabel: `Viittaus ${refPeek.label}`,
                    })
                    setRefPeek(null)
                    setViewMode('canvas')
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--accent-ink)] font-medium cursor-pointer hover:bg-[var(--accent-soft)]"
                  title="Avaa viitattu laki linkitettynä korttina kankaalle"
                >
                  <Network className="w-3 h-3" />
                  <span>Kankaalle</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const targetId = remoteTarget?.canonicalId
                  setRefPeek(null)
                  void selectAct(catalogMatch.workId, targetId)
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--accent)] text-white font-medium cursor-pointer hover:opacity-90"
              >
                <span>Avaa säädös</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            </>
          )}
          {!catalogMatch && parsed.finlexUrl && (
            <a
              href={parsed.finlexUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium hover:bg-[var(--bg-hover)] no-underline"
            >
              <span>Finlex</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>
    </div>
  )
}
