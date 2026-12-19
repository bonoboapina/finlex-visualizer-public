import { diffWordsWithSpace } from 'diff'
import type { DiffOp, ProvisionRevision } from '../types/schema'

export function computeWordDiff(oldText: string, newText: string): DiffOp[] {
  if (oldText === newText) {
    return oldText ? [{ op: 'eq', text: oldText }] : []
  }
  const parts = diffWordsWithSpace(oldText, newText)
  const ops: DiffOp[] = []

  for (const part of parts) {
    const op: DiffOp['op'] = part.added ? 'ins' : part.removed ? 'del' : 'eq'
    const last = ops[ops.length - 1]
    if (last && last.op === op) {
      last.text += part.value
    } else if (part.value) {
      ops.push({ op, text: part.value })
    }
  }
  return ops
}

export interface SelectionRevisionMatch {
  revision: ProvisionRevision
  revisionIndex: number
  touched: boolean
  reason: 'added' | 'modified' | 'repealed' | 'renumbered' | 'untouched'
  matchedSnippet?: string
}

/**
 * Given a selected character range [start, end) in a specific targetRevisionIndex,
 * traces that range backward and forward through the sparse revision list using
 * diffFromPrev hunks to identify which revisions actually added, deleted, or modified
 * text intersecting the user's highlighted phrase.
 */
export function filterRevisionsBySelection(
  revisions: ProvisionRevision[],
  targetRevisionIndex: number,
  selStart: number,
  selEnd: number,
): SelectionRevisionMatch[] {
  if (revisions.length === 0) return []
  const clampedIdx = Math.max(0, Math.min(targetRevisionIndex, revisions.length - 1))
  const start = Math.max(0, Math.min(selStart, selEnd))
  const end = Math.max(start, selEnd)

  const results: SelectionRevisionMatch[] = revisions.map((rev, idx) => ({
    revision: rev,
    revisionIndex: idx,
    touched: false,
    reason: 'untouched',
  }))

  // Walk backwards from clampedIdx to 0 tracking the selected interval in each revision's text
  let curStart = start
  let curEnd = end

  for (let i = clampedIdx; i >= 0; i--) {
    const rev = revisions[i]
    if (i === 0 || rev.changeType === 'ADDED') {
      // Originating revision introduced the selected text if the interval is non-empty
      if (curEnd > curStart || i === clampedIdx) {
        results[i].touched = true
        results[i].reason = 'added'
        results[i].matchedSnippet = rev.text.slice(curStart, curEnd)
      }
      break
    }

    const diffOps = rev.diffFromPrev ?? computeWordDiff(revisions[i - 1].text, rev.text)
    let newPos = 0
    let oldPos = 0
    let touched = false
    let nextOldStart = Number.POSITIVE_INFINITY
    let nextOldEnd = 0

    for (const op of diffOps) {
      const len = op.text.length
      if (op.op === 'eq') {
        const segStart = newPos
        const segEnd = newPos + len
        const overlapStart = Math.max(curStart, segStart)
        const overlapEnd = Math.min(curEnd, segEnd)
        if (overlapEnd > overlapStart) {
          const mappedStart = oldPos + (overlapStart - segStart)
          const mappedEnd = oldPos + (overlapEnd - segStart)
          nextOldStart = Math.min(nextOldStart, mappedStart)
          nextOldEnd = Math.max(nextOldEnd, mappedEnd)
        }
        newPos += len
        oldPos += len
      } else if (op.op === 'ins') {
        const segStart = newPos
        const segEnd = newPos + len
        if (segEnd > curStart && segStart < curEnd) {
          touched = true
          // Anchor to the insertion point in old text
          nextOldStart = Math.min(nextOldStart, oldPos)
          nextOldEnd = Math.max(nextOldEnd, oldPos)
        }
        newPos += len
      } else if (op.op === 'del') {
        // A deletion right inside the tracked selection interval also counts as touching
        if (newPos > curStart && newPos < curEnd) {
          touched = true
          nextOldStart = Math.min(nextOldStart, oldPos)
          nextOldEnd = Math.max(nextOldEnd, oldPos + len)
        } else if (newPos === curStart && curStart === curEnd) {
          touched = true
          nextOldStart = Math.min(nextOldStart, oldPos)
          nextOldEnd = Math.max(nextOldEnd, oldPos + len)
        }
        oldPos += len
      }
    }

    if (touched) {
      results[i].touched = true
      results[i].reason = rev.changeType === 'RENUMBERED' ? 'renumbered' : 'modified'
      results[i].matchedSnippet = rev.text.slice(curStart, curEnd)
    }

    if (nextOldStart === Number.POSITIVE_INFINITY) {
      // The entire selected phrase was newly introduced in revision i!
      results[i].touched = true
      results[i].reason = 'added'
      break
    }

    curStart = nextOldStart
    curEnd = Math.max(nextOldStart, nextOldEnd)
  }

  // Walk forwards from clampedIdx + 1 to end
  let fwdStart = start
  let fwdEnd = end
  for (let i = clampedIdx + 1; i < revisions.length; i++) {
    const rev = revisions[i]
    if (rev.changeType === 'REPEALED') {
      results[i].touched = true
      results[i].reason = 'repealed'
      break
    }

    const prevRev = revisions[i - 1]
    const diffOps = rev.diffFromPrev ?? computeWordDiff(prevRev.text, rev.text)
    let oldPos = 0
    let newPos = 0
    let touched = false
    let nextNewStart = Number.POSITIVE_INFINITY
    let nextNewEnd = 0

    for (const op of diffOps) {
      const len = op.text.length
      if (op.op === 'eq') {
        const segStart = oldPos
        const segEnd = oldPos + len
        const overlapStart = Math.max(fwdStart, segStart)
        const overlapEnd = Math.min(fwdEnd, segEnd)
        if (overlapEnd > overlapStart) {
          const mappedStart = newPos + (overlapStart - segStart)
          const mappedEnd = newPos + (overlapEnd - segStart)
          nextNewStart = Math.min(nextNewStart, mappedStart)
          nextNewEnd = Math.max(nextNewEnd, mappedEnd)
        }
        oldPos += len
        newPos += len
      } else if (op.op === 'del') {
        const segStart = oldPos
        const segEnd = oldPos + len
        if (segEnd > fwdStart && segStart < fwdEnd) {
          touched = true
          nextNewStart = Math.min(nextNewStart, newPos)
          nextNewEnd = Math.max(nextNewEnd, newPos)
        }
        oldPos += len
      } else if (op.op === 'ins') {
        if (oldPos > fwdStart && oldPos < fwdEnd) {
          touched = true
          nextNewStart = Math.min(nextNewStart, newPos)
          nextNewEnd = Math.max(nextNewEnd, newPos + len)
        }
        newPos += len
      }
    }

    if (touched) {
      results[i].touched = true
      results[i].reason = rev.changeType === 'RENUMBERED' ? 'renumbered' : 'modified'
    }

    if (nextNewStart === Number.POSITIVE_INFINITY) {
      results[i].touched = true
      results[i].reason = 'repealed'
      break
    }

    fwdStart = nextNewStart
    fwdEnd = Math.max(nextNewStart, nextNewEnd)
  }

  return results
}

export interface ParsedAknHref {
  kind: 'entryIntoForce' | 'statute' | 'proposal' | 'internalAnchor' | 'external'
  rawHref: string
  workId?: string
  docNumber?: string
  fragment?: string
  finlexUrl?: string
}

const STATUTE_RE = /^\/akn\/fi\/act\/statute(?:-consolidated)?\/(\d{4})\/([^/#]+)(?:#(.+))?$/
const PROPOSAL_RE = /^\/akn\/fi\/doc\/government-proposal\/(\d{4})\/([^/#]+)$/

export function parseAknHref(href: string): ParsedAknHref {
  if (!href) {
    return { kind: 'external', rawHref: '' }
  }
  if (href.startsWith('#entryIntoForce')) {
    return {
      kind: 'entryIntoForce',
      rawHref: href,
      fragment: href.slice(1),
    }
  }
  if (href.startsWith('#')) {
    return {
      kind: 'internalAnchor',
      rawHref: href,
      fragment: href.slice(1),
    }
  }
  const sm = STATUTE_RE.exec(href)
  if (sm) {
    const year = sm[1]
    const num = sm[2]
    const fragment = sm[3]
    return {
      kind: 'statute',
      rawHref: href,
      workId: `${year}/${num}`,
      docNumber: `${num}/${year}`,
      fragment,
      finlexUrl: `https://finlex.fi/fi/lainsaadanto/${year}/${num}`,
    }
  }
  const pm = PROPOSAL_RE.exec(href)
  if (pm) {
    const year = pm[1]
    const num = pm[2]
    return {
      kind: 'proposal',
      rawHref: href,
      docNumber: `HE ${num}/${year}`,
      finlexUrl: `https://www.eduskunta.fi/FI/vaski/HallituksenEsitys/Sivut/HE_${num}+${year}.aspx`,
    }
  }
  return {
    kind: 'external',
    rawHref: href,
    finlexUrl: /^https?:\/\//i.test(href) ? href : undefined,
  }
}
