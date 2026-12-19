import { describe, expect, it } from 'vitest'
import type { ProvisionRevision } from '../../types/schema'
import { computeWordDiff, filterRevisionsBySelection, parseAknHref } from '../diffHelpers'

describe('diffHelpers', () => {
  it('computes lossless whitespace-preserving word diffs', () => {
    const oldText = 'Tätä lakia sovelletaan ajoneuvoihin.'
    const newText = 'Tätä lakia sovelletaan moottoriajoneuvoihin ja perävaunuihin.'
    const ops = computeWordDiff(oldText, newText)
    expect(ops.filter((o) => o.op !== 'ins').map((o) => o.text).join('')).toBe(oldText)
    expect(ops.filter((o) => o.op !== 'del').map((o) => o.text).join('')).toBe(newText)
  })

  it('traces text-selection character ranges through sparse revision history', () => {
    const revisions: ProvisionRevision[] = [
      {
        versionId: 'v1',
        rawEId: 'sec_1',
        changeType: 'ADDED',
        text: 'Alpha beta gamma delta.',
        refs: [],
        childIds: [],
      },
      {
        versionId: 'v2',
        rawEId: 'sec_1v2',
        changeType: 'MODIFIED',
        text: 'Alpha beta EPSILON delta.',
        refs: [],
        childIds: [],
      },
      {
        versionId: 'v3',
        rawEId: 'sec_1v3',
        changeType: 'MODIFIED',
        text: 'OMEGA beta EPSILON delta.',
        refs: [],
        childIds: [],
      },
    ]

    // Highlight "EPSILON" in v3 -> replaced "gamma" in v2, untouched in v3 and v1
    const start = revisions[2].text.indexOf('EPSILON')
    const end = start + 'EPSILON'.length
    const matches = filterRevisionsBySelection(revisions, 2, start, end)

    expect(matches[2].touched).toBe(false)
    expect(matches[1].touched).toBe(true)
    expect(matches[1].reason).toBe('modified')
    expect(matches[0].touched).toBe(false)

    // Highlight "delta" in v3 -> unchanged in v2 and v3, traced back to v1 ADDED
    const dStart = revisions[2].text.indexOf('delta')
    const dEnd = dStart + 'delta'.length
    const dMatches = filterRevisionsBySelection(revisions, 2, dStart, dEnd)
    expect(dMatches[2].touched).toBe(false)
    expect(dMatches[1].touched).toBe(false)
    expect(dMatches[0].touched).toBe(true)
    expect(dMatches[0].reason).toBe('added')
  })

  it('parses AKN statute, entryIntoForce, internal anchor, proposal, and external hrefs', () => {
    expect(parseAknHref('#entryIntoForce_20200360')).toMatchObject({
      kind: 'entryIntoForce',
      fragment: 'entryIntoForce_20200360',
    })
    expect(parseAknHref('/akn/fi/act/statute-consolidated/2018/729#sec_89')).toMatchObject({
      kind: 'statute',
      workId: '2018/729',
      docNumber: '729/2018',
      fragment: 'sec_89',
      finlexUrl: 'https://finlex.fi/fi/lainsaadanto/2018/729',
    })
    expect(parseAknHref('/akn/fi/doc/government-proposal/2023/82')).toMatchObject({
      kind: 'proposal',
      docNumber: 'HE 82/2023',
      finlexUrl: 'https://www.eduskunta.fi/FI/vaski/HallituksenEsitys/Sivut/HE_82+2023.aspx',
    })
    expect(parseAknHref('https://finlex.fi')).toMatchObject({
      kind: 'external',
      finlexUrl: 'https://finlex.fi',
    })
  })
})
