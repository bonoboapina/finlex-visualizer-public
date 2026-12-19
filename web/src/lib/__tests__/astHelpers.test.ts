import { describe, expect, it } from 'vitest'
import type { ActBundle } from '../../types/schema'
import {
  buildVersionIndexMap,
  flattenCompareVersions,
  flattenSingleVersion,
  getRevisionAtVersionIndex,
  getVersionsTouchingSubtree,
} from '../astHelpers'

function makeSampleBundle(): ActBundle {
  return {
    workId: '2020/10',
    docNumber: '10/2020',
    eliUri: 'http://data.finlex.fi/eli/sd/2020/10/ajantasa',
    title: 'Esimerkkilaki',
    isInForce: true,
    metadata: {
      keywords: [],
      repeals: [],
      repealedBy: [],
      issuedUnderThisAct: [],
      pendingProposals: [],
      corrigenda: [],
      editorialNotes: [],
    },
    versions: [
      {
        versionId: '20200010',
        folderName: 'fin@',
        isBase: true,
        dateConsolidated: '2020-01-01',
        stats: { added: 3, modified: 0, repealed: 0, renumbered: 0 },
      },
      {
        versionId: '20210050',
        folderName: 'fin@20210050',
        isBase: false,
        dateConsolidated: '2021-06-01',
        amendingActLabel: '50/2021',
        stats: { added: 1, modified: 1, repealed: 1, renumbered: 0 },
      },
    ],
    treeByVersion: {
      '20200010': ['chp_1'],
      '20210050': ['chp_1'],
    },
    nodes: {
      chp_1: {
        canonicalId: 'chp_1',
        parentId: null,
        nodeType: 'chapter',
        revisions: [
          {
            versionId: '20200010',
            rawEId: 'chp_1',
            changeType: 'ADDED',
            num: '1 luku',
            heading: 'Yleiset säännökset',
            text: '',
            refs: [],
            childIds: ['chp_1__sec_1', 'chp_1__sec_2'],
          },
          {
            versionId: '20210050',
            rawEId: 'chp_1',
            changeType: 'MODIFIED',
            num: '1 luku',
            heading: 'Yleiset säännökset',
            text: '',
            refs: [],
            childIds: ['chp_1__sec_1', 'chp_1__sec_3'],
          },
        ],
      },
      chp_1__sec_1: {
        canonicalId: 'chp_1__sec_1',
        parentId: 'chp_1',
        nodeType: 'section',
        revisions: [
          {
            versionId: '20200010',
            rawEId: 'chp_1__sec_1',
            changeType: 'ADDED',
            num: '1 §',
            heading: 'Tarkoitus',
            text: 'Lain tarkoituksena on edistää turvallisuutta.',
            refs: [],
            childIds: [],
          },
          {
            versionId: '20210050',
            rawEId: 'chp_1__sec_1v20210050',
            changeType: 'MODIFIED',
            blameLabel: '1.6.2021/50',
            num: '1 §',
            heading: 'Tarkoitus',
            text: 'Lain tarkoituksena on edistää kestävää turvallisuutta.',
            refs: [],
            diffFromPrev: [
              { op: 'eq', text: 'Lain tarkoituksena on edistää ' },
              { op: 'ins', text: 'kestävää ' },
              { op: 'eq', text: 'turvallisuutta.' },
            ],
            childIds: [],
          },
        ],
      },
      chp_1__sec_2: {
        canonicalId: 'chp_1__sec_2',
        parentId: 'chp_1',
        nodeType: 'section',
        revisions: [
          {
            versionId: '20200010',
            rawEId: 'chp_1__sec_2',
            changeType: 'ADDED',
            num: '2 §',
            text: 'Kumottava pykälä.',
            refs: [],
            childIds: [],
          },
          {
            versionId: '20210050',
            rawEId: 'chp_1__sec_2',
            changeType: 'REPEALED',
            num: '2 §',
            text: 'Kumottava pykälä.',
            refs: [],
            childIds: [],
          },
        ],
      },
      chp_1__sec_3: {
        canonicalId: 'chp_1__sec_3',
        parentId: 'chp_1',
        nodeType: 'section',
        revisions: [
          {
            versionId: '20210050',
            rawEId: 'chp_1__sec_3v20210050',
            changeType: 'ADDED',
            blameLabel: '1.6.2021/50',
            num: '3 §',
            text: 'Uusi pykälä.',
            refs: [],
            childIds: [],
          },
        ],
      },
    },
  }
}

describe('astHelpers', () => {
  it('reconstructs sparse revisions and treats REPEALED as absent', () => {
    const bundle = makeSampleBundle()
    const vMap = buildVersionIndexMap(bundle)

    expect(getRevisionAtVersionIndex(bundle.nodes.chp_1__sec_2, 0, vMap).revision?.num).toBe('2 §')
    expect(getRevisionAtVersionIndex(bundle.nodes.chp_1__sec_2, 1, vMap).revision).toBeNull()
    expect(getRevisionAtVersionIndex(bundle.nodes.chp_1__sec_3, 0, vMap).revision).toBeNull()
    expect(getRevisionAtVersionIndex(bundle.nodes.chp_1__sec_3, 1, vMap).revision?.num).toBe('3 §')
  })

  it('flattens a single version with inline diff ops and blame labels', () => {
    const bundle = makeSampleBundle()
    const { rows, outline } = flattenSingleVersion(bundle, '20210050', {
      showInlineDiffInVersion: true,
      showExtraTrees: { entryIntoForce: false, attachments: false, conclusions: false },
    })

    expect(rows.map((r) => r.canonicalId)).toEqual(['chp_1', 'chp_1__sec_1', 'chp_1__sec_3'])
    expect(rows[1].diffStatus).toBe('MODIFIED')
    expect(rows[1].inlineDiffOps?.some((o) => o.op === 'ins' && o.text.includes('kestävää'))).toBe(true)
    expect(rows[1].effectiveBlameLabel).toBe('1.6.2021/50')
    expect(outline.length).toBe(1)
  })

  it('compares V_a <-> V_b chronologically even when passed in reverse order', () => {
    const bundle = makeSampleBundle()
    const cmp = flattenCompareVersions(bundle, '20210050', '20200010', false)
    expect(cmp.summary).toEqual({ added: 1, modified: 1, repealed: 1 })
    const byId = new Map(cmp.rows.map((r) => [r.canonicalId, r]))
    expect(byId.get('chp_1__sec_1')?.diffStatus).toBe('MODIFIED')
    expect(byId.get('chp_1__sec_2')?.diffStatus).toBe('REPEALED')
    expect(byId.get('chp_1__sec_3')?.diffStatus).toBe('ADDED')

    const changedOnly = flattenCompareVersions(bundle, '20200010', '20210050', true)
    // Structural ancestor chp_1 is retained alongside changed sections
    expect(changedOnly.rows.map((r) => r.canonicalId)).toContain('chp_1')
    expect(changedOnly.rows.length).toBe(4)
  })

  it('aggregates versions touching a subtree', () => {
    const bundle = makeSampleBundle()
    const touched = getVersionsTouchingSubtree(bundle, 'chp_1')
    expect(touched.get('20200010')).toBe('ADDED')
    expect(touched.get('20210050')).toBe('REPEALED')
  })
})
