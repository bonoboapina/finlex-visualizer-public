import type {
  ActBundle,
  ActVersionMeta,
  ChangeType,
  DiffOp,
  ProvisionNodeType,
  ProvisionRevision,
  ProvisionTimeline,
} from '../types/schema'
import { computeWordDiff } from './diffHelpers'

export interface RenderRow {
  key: string
  kind: 'node' | 'divider'
  dividerLabel?: string
  dividerId?: string
  canonicalId: string
  nodeType: ProvisionNodeType
  depth: number
  ancestorChain: string[]
  timeline?: ProvisionTimeline
  revision?: ProvisionRevision
  /** Previous revision in compare mode (V_a) */
  comparePrevRevision?: ProvisionRevision
  /** Diff status either in V_a <-> V_b mode or when highlighting changes in V_t */
  diffStatus?: ChangeType | 'UNCHANGED'
  /** Word-level diff ops for display when diffing is active */
  inlineDiffOps?: DiffOp[]
  /** Number of non-initial modifications across entire act history */
  editCount: number
  /** Total revision entries (including initial ADDED) */
  revisionCount: number
  /** Whether node was changed in the currently active V_t */
  changedInActiveVersion: boolean
  /** Latest non-empty blame label up to active version */
  effectiveBlameLabel?: string
  /** Version metadata corresponding to the active revision's versionId */
  effectiveVersionMeta?: ActVersionMeta
  /** Readable label for outline/breadcrumb e.g. "2 luku", "15 §", "2 mom." */
  shortLabel: string
  /** Subsection index among sibling subsections (1-based) for "2 mom." display */
  subsectionIndex?: number
  /** Tree bucket */
  sectionGroup: 'main' | 'entryIntoForce' | 'attachments' | 'conclusions'
}

export interface OutlineEntry {
  canonicalId: string
  nodeType: ProvisionNodeType
  label: string
  heading?: string
  rowIndex: number
  churnScore: number
  sectionGroup: 'main' | 'entryIntoForce' | 'attachments' | 'conclusions'
}

export function buildVersionIndexMap(bundle: ActBundle): Map<string, number> {
  const map = new Map<string, number>()
  bundle.versions.forEach((v, idx) => map.set(v.versionId, idx))
  return map
}

export function getRevisionAtVersionIndex(
  timeline: ProvisionTimeline | undefined,
  targetIdx: number,
  versionIndexMap: Map<string, number>,
): { revision: ProvisionRevision | null; revIndex: number } {
  if (!timeline) return { revision: null, revIndex: -1 }
  let chosen: ProvisionRevision | null = null
  let chosenIdx = -1
  for (let i = 0; i < timeline.revisions.length; i++) {
    const rev = timeline.revisions[i]
    const vIdx = versionIndexMap.get(rev.versionId)
    if (vIdx !== undefined && vIdx <= targetIdx) {
      chosen = rev
      chosenIdx = i
    } else if (vIdx !== undefined && vIdx > targetIdx) {
      break
    }
  }
  if (!chosen || chosen.changeType === 'REPEALED') {
    return { revision: null, revIndex: chosenIdx }
  }
  return { revision: chosen, revIndex: chosenIdx }
}

export function formatShortLabel(
  nodeType: ProvisionNodeType,
  canonicalId: string,
  num?: string,
  heading?: string,
  subsectionIndex?: number,
): string {
  if (num) return num
  if (nodeType === 'subsection') {
    if (subsectionIndex) return `${subsectionIndex} mom.`
    const m = /__subsec_(\d+[a-z]?)$/i.exec(canonicalId)
    return m ? `${m[1]} mom.` : 'mom.'
  }
  if (nodeType === 'paragraph') {
    const m = /__para_(\d+[a-z]?)$/i.exec(canonicalId)
    return m ? `${m[1]})` : 'kohta'
  }
  if (nodeType === 'subparagraph') {
    const m = /__subpara_([a-z0-9]+)$/i.exec(canonicalId)
    return m ? `${m[1]})` : 'alakohta'
  }
  if (nodeType === 'intro') return 'johdanto'
  if (nodeType === 'wrapUp') return 'loppuosa'
  if (nodeType === 'noteAuthorial') return 'huomautus'
  if (nodeType === 'entryIntoForce') return heading ?? 'Voimaantulo'
  if (nodeType === 'attachment') return heading ?? 'Liite'
  if (nodeType === 'conclusions') return 'Päätössanat'
  if (heading) return heading.slice(0, 32)
  return canonicalId
}

export function formatCanonicalLabel(canonicalId: string): string {
  const parts = canonicalId.split('__')
  const labels: string[] = []
  for (const seg of parts) {
    const partM = /^part_(.+)$/i.exec(seg)
    if (partM) {
      labels.push(`${partM[1]} osa`)
      continue
    }
    const chpM = /^chp_(.+)$/i.exec(seg)
    if (chpM) {
      labels.push(`${chpM[1]} luku`)
      continue
    }
    const secM = /^sec_(.+)$/i.exec(seg)
    if (secM) {
      labels.push(`${secM[1]} §`)
      continue
    }
    const subM = /^subsec_(.+)$/i.exec(seg)
    if (subM) {
      labels.push(`${subM[1]} mom.`)
      continue
    }
    const paraM = /^para_(.+)$/i.exec(seg)
    if (paraM) {
      labels.push(`${paraM[1]} kohta`)
      continue
    }
    const subpM = /^subpara_(.+)$/i.exec(seg)
    if (subpM) {
      labels.push(`${subpM[1]} alakohta`)
      continue
    }
  }
  return labels.length > 0 ? labels.join(' ') : canonicalId
}

export function getEffectiveBlame(
  timeline: ProvisionTimeline,
  revIndex: number,
  versionById: Map<string, ActVersionMeta>,
): { label?: string; versionMeta?: ActVersionMeta } {
  const activeRev = timeline.revisions[revIndex]
  const vMeta = activeRev ? versionById.get(activeRev.versionId) : undefined

  for (let i = revIndex; i >= 0; i--) {
    const r = timeline.revisions[i]
    if (r.blameLabel) {
      return { label: r.blameLabel, versionMeta: versionById.get(r.versionId) ?? vMeta }
    }
  }
  if (vMeta?.amendingActLabel) {
    return { label: vMeta.amendingActLabel, versionMeta: vMeta }
  }
  if (vMeta?.dateConsolidated) {
    return { label: vMeta.dateConsolidated, versionMeta: vMeta }
  }
  return { label: activeRev?.versionId, versionMeta: vMeta }
}

export function getChurnLevel(editCount: number): 0 | 1 | 2 | 3 | 4 {
  if (editCount <= 0) return 0
  if (editCount === 1) return 1
  if (editCount <= 3) return 2
  if (editCount <= 6) return 3
  return 4
}

export interface FlattenOptions {
  showInlineDiffInVersion: boolean
  showExtraTrees: {
    entryIntoForce: boolean
    attachments: boolean
    conclusions: boolean
  }
}

export function flattenSingleVersion(
  bundle: ActBundle,
  versionId: string,
  options: FlattenOptions,
): { rows: RenderRow[]; outline: OutlineEntry[] } {
  const versionIndexMap = buildVersionIndexMap(bundle)
  const versionById = new Map(bundle.versions.map((v) => [v.versionId, v]))
  const targetIdx = versionIndexMap.get(versionId) ?? bundle.versions.length - 1
  const rows: RenderRow[] = []
  const outline: OutlineEntry[] = []
  const visited = new Set<string>()

  const walk = (
    cid: string,
    depth: number,
    ancestors: string[],
    sectionGroup: RenderRow['sectionGroup'],
    subsectionIndex?: number,
  ) => {
    if (visited.has(cid)) return
    visited.add(cid)
    const tl = bundle.nodes[cid]
    if (!tl) return
    const { revision, revIndex } = getRevisionAtVersionIndex(tl, targetIdx, versionIndexMap)
    if (!revision) return

    const ancestorChain = [...ancestors, cid]
    const editCount = Math.max(
      0,
      tl.revisions.filter((r, idx) => idx > 0 && r.changeType !== 'REPEALED').length,
    )
    const changedInActiveVersion = revision.versionId === versionId && targetIdx > 0
    const blame = getEffectiveBlame(tl, revIndex, versionById)
    const shortLabel = formatShortLabel(
      tl.nodeType,
      cid,
      revision.num,
      revision.heading,
      subsectionIndex,
    )

    let diffStatus: RenderRow['diffStatus'] = 'UNCHANGED'
    let inlineDiffOps: DiffOp[] | undefined

    if (options.showInlineDiffInVersion && changedInActiveVersion) {
      diffStatus = revision.changeType
      if (revision.diffFromPrev && revision.diffFromPrev.length > 0) {
        inlineDiffOps = revision.diffFromPrev
      }
    }

    const rowIndex = rows.length
    rows.push({
      key: cid,
      kind: 'node',
      canonicalId: cid,
      nodeType: tl.nodeType,
      depth,
      ancestorChain,
      timeline: tl,
      revision,
      diffStatus,
      inlineDiffOps,
      editCount,
      revisionCount: tl.revisions.length,
      changedInActiveVersion,
      effectiveBlameLabel: blame.label,
      effectiveVersionMeta: blame.versionMeta,
      shortLabel,
      subsectionIndex,
      sectionGroup,
    })

    if (
      sectionGroup === 'main' &&
      (tl.nodeType === 'part' || tl.nodeType === 'chapter' || tl.nodeType === 'crossHeading')
    ) {
      outline.push({
        canonicalId: cid,
        nodeType: tl.nodeType,
        label: revision.num ?? shortLabel,
        heading: revision.heading,
        rowIndex,
        churnScore: editCount,
        sectionGroup,
      })
    }

    let subsecCounter = 0
    for (const childId of revision.childIds) {
      const childTl = bundle.nodes[childId]
      let nextSubsecIdx: number | undefined
      if (childTl?.nodeType === 'subsection') {
        subsecCounter += 1
        nextSubsecIdx = subsecCounter
      }
      walk(childId, depth + 1, ancestorChain, sectionGroup, nextSubsecIdx)
    }
  }

  const mainRoots = bundle.treeByVersion[versionId] ?? []
  for (const rootId of mainRoots) {
    walk(rootId, 0, [], 'main')
  }

  // If act has no chapters/parts in outline, add top-level sections to outline
  if (outline.length === 0) {
    rows.forEach((r, idx) => {
      if (r.sectionGroup === 'main' && r.nodeType === 'section') {
        outline.push({
          canonicalId: r.canonicalId,
          nodeType: r.nodeType,
          label: r.revision?.num ?? r.shortLabel,
          heading: r.revision?.heading,
          rowIndex: idx,
          churnScore: r.editCount,
          sectionGroup: 'main',
        })
      }
    })
  }

  const extras = bundle.extraTreesByVersion?.[versionId]
  if (extras) {
    const appendExtra = (
      group: 'entryIntoForce' | 'attachments' | 'conclusions',
      ids: string[] | undefined,
      dividerLabel: string,
    ) => {
      if (!ids || ids.length === 0) return
      const dividerRowIdx = rows.length
      rows.push({
        key: `__divider_${group}`,
        kind: 'divider',
        dividerLabel,
        dividerId: group,
        canonicalId: `__divider_${group}`,
        nodeType: 'hcontainer',
        depth: 0,
        ancestorChain: [],
        editCount: 0,
        revisionCount: 0,
        changedInActiveVersion: false,
        shortLabel: dividerLabel,
        sectionGroup: group,
      })
      outline.push({
        canonicalId: `__divider_${group}`,
        nodeType: 'hcontainer',
        label: dividerLabel,
        rowIndex: dividerRowIdx,
        churnScore: 0,
        sectionGroup: group,
      })
      for (const id of ids) {
        walk(id, 0, [], group)
      }
    }

    if (options.showExtraTrees.conclusions) {
      appendExtra('conclusions', extras.conclusions, 'Päätössanat')
    }
    if (options.showExtraTrees.entryIntoForce) {
      appendExtra('entryIntoForce', extras.entryIntoForce, 'Voimaantulo- ja siirtymäsäännökset')
    }
    if (options.showExtraTrees.attachments) {
      appendExtra('attachments', extras.attachments, 'Liitteet')
    }
  }

  return { rows, outline }
}

/**
 * Compares two arbitrary versions V_a (older) and V_b (newer) and interleaves
 * repealed nodes from V_a alongside current/added/modified nodes from V_b.
 */
export function flattenCompareVersions(
  bundle: ActBundle,
  versionAId: string,
  versionBId: string,
  changedOnly: boolean,
): { rows: RenderRow[]; outline: OutlineEntry[]; summary: { added: number; modified: number; repealed: number } } {
  const versionIndexMap = buildVersionIndexMap(bundle)
  const versionById = new Map(bundle.versions.map((v) => [v.versionId, v]))
  const rawIdxA = versionIndexMap.get(versionAId) ?? 0
  const rawIdxB = versionIndexMap.get(versionBId) ?? bundle.versions.length - 1

  // Always diff chronologically: older -> newer
  const oldIdx = Math.min(rawIdxA, rawIdxB)
  const newIdx = Math.max(rawIdxA, rawIdxB)
  const oldVid = bundle.versions[oldIdx].versionId
  const newVid = bundle.versions[newIdx].versionId

  const allRows: RenderRow[] = []
  const visited = new Set<string>()
  const summary = { added: 0, modified: 0, repealed: 0 }

  // Merge ordered child lists from old and new preserving relative order
  const mergeIds = (oldIds: string[], newIds: string[]): string[] => {
    const result: string[] = []
    const inNew = new Set(newIds)
    const emitted = new Set<string>()

    let oi = 0
    for (const nid of newIds) {
      while (oi < oldIds.length && !inNew.has(oldIds[oi])) {
        if (!emitted.has(oldIds[oi])) {
          result.push(oldIds[oi])
          emitted.add(oldIds[oi])
        }
        oi++
      }
      if (!emitted.has(nid)) {
        result.push(nid)
        emitted.add(nid)
      }
      if (oi < oldIds.length && oldIds[oi] === nid) {
        oi++
      }
    }
    while (oi < oldIds.length) {
      if (!emitted.has(oldIds[oi])) {
        result.push(oldIds[oi])
        emitted.add(oldIds[oi])
      }
      oi++
    }
    return result
  }

  const walk = (cid: string, depth: number, ancestors: string[], subsectionIndex?: number) => {
    if (visited.has(cid)) return
    visited.add(cid)
    const tl = bundle.nodes[cid]
    if (!tl) return

    const oldLookup = getRevisionAtVersionIndex(tl, oldIdx, versionIndexMap)
    const newLookup = getRevisionAtVersionIndex(tl, newIdx, versionIndexMap)
    const revOld = oldLookup.revision
    const revNew = newLookup.revision
    if (!revOld && !revNew) return

    const ancestorChain = [...ancestors, cid]
    const editCount = Math.max(
      0,
      tl.revisions.filter((r, idx) => idx > 0 && r.changeType !== 'REPEALED').length,
    )

    let diffStatus: RenderRow['diffStatus'] = 'UNCHANGED'
    let inlineDiffOps: DiffOp[] | undefined

    if (!revOld && revNew) {
      diffStatus = 'ADDED'
      summary.added += 1
    } else if (revOld && !revNew) {
      diffStatus = 'REPEALED'
      summary.repealed += 1
    } else if (revOld && revNew) {
      const textChanged = revOld.text !== revNew.text
      const metaChanged = revOld.heading !== revNew.heading || revOld.num !== revNew.num
      if (textChanged || metaChanged) {
        diffStatus = 'MODIFIED'
        summary.modified += 1
        if (textChanged) {
          inlineDiffOps = computeWordDiff(revOld.text, revNew.text)
        }
      }
    }

    const displayRev = revNew ?? revOld!
    const blame = getEffectiveBlame(
      tl,
      revNew ? newLookup.revIndex : oldLookup.revIndex,
      versionById,
    )
    const shortLabel = formatShortLabel(
      tl.nodeType,
      cid,
      displayRev.num,
      displayRev.heading,
      subsectionIndex,
    )

    allRows.push({
      key: `${cid}__cmp`,
      kind: 'node',
      canonicalId: cid,
      nodeType: tl.nodeType,
      depth,
      ancestorChain,
      timeline: tl,
      revision: displayRev,
      comparePrevRevision: revOld ?? undefined,
      diffStatus,
      inlineDiffOps,
      editCount,
      revisionCount: tl.revisions.length,
      changedInActiveVersion: diffStatus !== 'UNCHANGED',
      effectiveBlameLabel: blame.label,
      effectiveVersionMeta: blame.versionMeta,
      shortLabel,
      subsectionIndex,
      sectionGroup: 'main',
    })

    const mergedChildren = mergeIds(revOld?.childIds ?? [], revNew?.childIds ?? [])
    let subsecCounter = 0
    for (const childId of mergedChildren) {
      const childTl = bundle.nodes[childId]
      let nextSubsecIdx: number | undefined
      if (childTl?.nodeType === 'subsection') {
        subsecCounter += 1
        nextSubsecIdx = subsecCounter
      }
      walk(childId, depth + 1, ancestorChain, nextSubsecIdx)
    }
  }

  const mergedRoots = mergeIds(
    bundle.treeByVersion[oldVid] ?? [],
    bundle.treeByVersion[newVid] ?? [],
  )
  for (const rootId of mergedRoots) {
    walk(rootId, 0, [])
  }

  let rows = allRows
  if (changedOnly) {
    // Keep changed rows AND their structural ancestor context (chapter/section)
    const keepIds = new Set<string>()
    for (const row of allRows) {
      if (row.diffStatus && row.diffStatus !== 'UNCHANGED') {
        keepIds.add(row.canonicalId)
        for (const anc of row.ancestorChain) {
          keepIds.add(anc)
        }
      }
    }
    rows = allRows.filter((r) => keepIds.has(r.canonicalId))
  }

  const outline: OutlineEntry[] = []
  rows.forEach((r, idx) => {
    if (r.nodeType === 'part' || r.nodeType === 'chapter' || r.nodeType === 'crossHeading') {
      outline.push({
        canonicalId: r.canonicalId,
        nodeType: r.nodeType,
        label: r.revision?.num ?? r.shortLabel,
        heading: r.revision?.heading,
        rowIndex: idx,
        churnScore: r.editCount,
        sectionGroup: 'main',
      })
    }
  })

  return { rows, outline, summary }
}

/**
 * Returns the set of versionIds that modified a canonicalId (or any descendant of it).
 */
export function getVersionsTouchingSubtree(
  bundle: ActBundle,
  canonicalId: string,
): Map<string, ChangeType> {
  const touched = new Map<string, ChangeType>()
  const prefix = `${canonicalId}__`

  const priority: Record<ChangeType, number> = {
    REPEALED: 4,
    ADDED: 3,
    RENUMBERED: 2,
    MODIFIED: 1,
  }

  for (const [cid, tl] of Object.entries(bundle.nodes)) {
    if (cid !== canonicalId && !cid.startsWith(prefix)) continue
    for (const rev of tl.revisions) {
      const existing = touched.get(rev.versionId)
      if (!existing || priority[rev.changeType] > priority[existing]) {
        touched.set(rev.versionId, rev.changeType)
      }
    }
  }
  return touched
}
