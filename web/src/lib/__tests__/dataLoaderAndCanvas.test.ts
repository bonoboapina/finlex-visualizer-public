import { beforeEach, describe, expect, it } from 'vitest'
import type { ActBundle } from '../../types/schema'
import { useAppStore } from '../../store/useAppStore'
import {
  decodeCanvasHash,
  encodeCanvasHash,
  parsePersistedCanvasPayload,
  useCanvasStore,
} from '../../store/useCanvasStore'
import { getMainPdfUrl, getMediaUrl, workIdToSlug } from '../dataLoader'
import {
  clearBrowserCache,
  getBrowserCacheStats,
  getCachedActFromIdb,
  putCachedActInIdb,
} from '../idbCache'

function makeDummyBundle(workId: string, latestVersionId: string): ActBundle {
  return {
    workId,
    docNumber: workId.split('/').reverse().join('/'),
    eliUri: `http://data.finlex.fi/eli/sd/${workId}/ajantasa`,
    title: 'Testilaki',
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
        versionId: '20200001',
        folderName: 'fin@',
        isBase: true,
        dateConsolidated: '2020-01-01',
        stats: { added: 1, modified: 0, repealed: 0, renumbered: 0 },
      },
      {
        versionId: latestVersionId,
        folderName: `fin@${latestVersionId}`,
        isBase: false,
        dateConsolidated: '2024-01-01',
        stats: { added: 0, modified: 1, repealed: 0, renumbered: 0 },
      },
    ],
    nodes: {},
    treeByVersion: {
      '20200001': [],
      [latestVersionId]: [],
    },
  }
}

describe('dataLoader direct Finlex URL helpers', () => {
  it('builds direct Finlex Open Data HATEOAS URLs for images and corrigenda PDFs', () => {
    expect(workIdToSlug('2018/729')).toBe('2018_729')
    expect(getMediaUrl('2018/729', 'media/6906.gif')).toBe(
      'https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2018/729/fin%40latest/media/6906.gif',
    )
    expect(getMediaUrl('2018/729', 'media/corrigenda/sk20180729_1.pdf', 'fin@20261079')).toBe(
      'https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2018/729/fin%4020261079/corrigenda/sk20180729_1.pdf',
    )
    // Critical Finlex quirk: fin@latest returns 404 for corrigenda, so fall back to fin@
    expect(getMediaUrl('2018/729', 'media/corrigenda/sk20180729_1.pdf', 'fin@latest')).toBe(
      'https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2018/729/fin%40/corrigenda/sk20180729_1.pdf',
    )
    expect(getMainPdfUrl('2018/729', 'fin@20261079')).toBe(
      'https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2018/729/fin%4020261079/main.pdf',
    )
  })
})

describe('idbCache (memory fallback in Node/Vitest)', () => {
  beforeEach(async () => {
    await clearBrowserCache()
  })

  it('stores, serves, invalidates stale versions, reports stats, and clears', async () => {
    const bundle = makeDummyBundle('2018/729', '20261079')
    await putCachedActInIdb('2018/729', '20261079', bundle)

    expect((await getCachedActFromIdb('2018/729', '20261079'))?.title).toBe('Testilaki')
    const stats = await getBrowserCacheStats()
    expect(stats.cachedActs).toBe(1)
    expect(stats.totalCacheBytes).toBeGreaterThan(0)
    expect(stats.storageBackend).toBe('memory')

    // Version mismatch invalidates cached record
    expect(await getCachedActFromIdb('2018/729', '20270001')).toBeNull()
    expect((await getBrowserCacheStats()).cachedActs).toBe(0)
  })
})

describe('useAppStore.setVersionRange', () => {
  it('commits active (newer) and compare (older) chronologically in one update', () => {
    const bundle = makeDummyBundle('2018/729', '20261079')
    useAppStore.setState({
      bundle,
      activeVersionId: '20261079',
      compareVersionId: null,
    })

    // Passed reversed -> activeVersionId is still newer, compareVersionId is older
    useAppStore.getState().setVersionRange('20261079', '20200001')
    expect(useAppStore.getState().activeVersionId).toBe('20261079')
    expect(useAppStore.getState().compareVersionId).toBe('20200001')

    // Same version clears compare mode
    useAppStore.getState().setVersionRange('20200001', '20200001')
    expect(useAppStore.getState().activeVersionId).toBe('20200001')
    expect(useAppStore.getState().compareVersionId).toBeNull()
  })
})

describe('useCanvasStore', () => {
  beforeEach(() => {
    useCanvasStore.setState({
      cards: [],
      edges: [],
      selectedCardId: null,
      nextZIndex: 10,
      cameraTarget: null,
      cameraSnapshot: { x: 40, y: 32, zoom: 0.92 },
    })
  })

  it('spawns primary statute, linked diff card, toggles compareChangedOnly, and cleans up edges', () => {
    const store = useCanvasStore.getState()
    const primaryId = store.ensurePrimaryStatuteCard('2018/729', 'Tieliikennelaki', '729/2018', '20261079')
    store.updateStatuteCardVersion(primaryId, '20261079', '20180729')
    store.toggleStatuteCardCompareChangedOnly(primaryId)

    const updatedPrimary = useCanvasStore.getState().cards.find((c) => c.id === primaryId)
    expect(updatedPrimary?.kind === 'statute' && updatedPrimary.compareVersionId).toBe('20180729')
    expect(updatedPrimary?.kind === 'statute' && updatedPrimary.compareChangedOnly).toBe(true)

    const diffId = store.spawnDiffCard({
      sourceCardId: primaryId,
      workId: '2018/729',
      actTitle: 'Tieliikennelaki',
      actDocNumber: '729/2018',
      canonicalId: 'chp_5__sec_89',
      provisionLabel: '89 §',
      sourceVersionId: '20261079',
    })

    expect(useCanvasStore.getState().cards).toHaveLength(2)
    expect(useCanvasStore.getState().edges).toHaveLength(1)
    expect(useCanvasStore.getState().edges[0]).toMatchObject({
      fromCardId: primaryId,
      toCardId: diffId,
      kind: 'diff',
    })

    store.resizeCard(diffId, 100, 1500)
    const resized = useCanvasStore.getState().cards.find((c) => c.id === diffId)!
    expect(resized.width).toBe(320)
    expect(resized.height).toBe(960)

    store.removeCard(diffId)
    expect(useCanvasStore.getState().cards).toHaveLength(1)
    expect(useCanvasStore.getState().edges).toHaveLength(0)
  })

  it('auto-layouts topological layers left-to-right', () => {
    const store = useCanvasStore.getState()
    const c1 = store.ensurePrimaryStatuteCard('2018/729', 'Tieliikennelaki', '729/2018')
    const c2 = store.spawnStatuteRefCard({
      sourceCardId: c1,
      workId: '2014/527',
      title: 'Ympäristönsuojelulaki',
      docNumber: '527/2014',
      edgeLabel: 'Viittaus',
    })
    store.autoLayoutCards()
    const cards = useCanvasStore.getState().cards
    const a = cards.find((c) => c.id === c1)!
    const b = cards.find((c) => c.id === c2)!
    expect(b.x).toBeGreaterThan(a.x + a.width)
  })

  it('round-trips #canvas= URL hashes and rejects malformed payloads safely', () => {
    const store = useCanvasStore.getState()
    const c1 = store.ensurePrimaryStatuteCard('2018/729', 'Tieliikennelaki', '729/2018', '20261079')
    store.spawnStatuteRefCard({
      sourceCardId: c1,
      workId: '2014/527',
      title: 'Ympäristönsuojelulaki',
      docNumber: '527/2014',
      edgeLabel: 'Viittaus YSL',
    })
    const hash = encodeCanvasHash()
    expect(hash.startsWith('#canvas=')).toBe(true)

    const decoded = decodeCanvasHash(hash)
    expect(decoded?.cards).toHaveLength(2)
    expect(decoded?.edges).toHaveLength(1)
    expect(decoded?.cards[0].title).toBe('Tieliikennelaki')
    expect(decoded?.cards[1].title).toBe('Ympäristönsuojelulaki')

    expect(decodeCanvasHash('#canvas=not-valid-base64!!!')).toBeNull()
    expect(parsePersistedCanvasPayload({ v: 2, cards: [], edges: [] })).toBeNull()
    expect(
      parsePersistedCanvasPayload({
        v: 1,
        cards: [{ id: 'bad' }],
        edges: [{ id: 'e1', fromCardId: 'bad', toCardId: 'missing', kind: 'diff', label: 'x' }],
        camera: { x: 0, y: 0, zoom: 1 },
      })?.cards,
    ).toEqual([])
  })
})
