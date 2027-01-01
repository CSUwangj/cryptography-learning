import { afterEach, expect, it, vi } from 'vitest'
import { readPublishedPageCatalog } from './catalog'

afterEach(() => vi.unstubAllGlobals())

it('keeps both destinations in catalog order and rejects IDs duplicated by invalid rows', async () => {
  const titles = { 'en-US': 'Public note', 'zh-CN': '公开笔记' }
  const row = { category: 'overlap', titles, module: 'notes-v1/entry.mjs' }
  vi.stubGlobal('fetch', async () => Response.json([
    { ...row, id: 'zebra', destination: 'learning' },
    { ...row, id: 'duplicate', destination: 'learning' },
    { ...row, id: 'legacy' },
    { ...row, id: 'duplicate', module: '../unapproved.js' },
    { ...row, id: 'bad-destination', destination: null },
    { ...row, id: 'blank-title', titles: { ...titles, 'zh-CN': ' ' } },
    { ...row, id: 'bad-path', module: 'notes-v1/entry.mjs?override' },
    { ...row, id: 'atlas', destination: 'learning' },
  ]))

  const catalog = await readPublishedPageCatalog(new AbortController().signal)
  expect(catalog).toEqual([
    { id: 'zebra', destination: 'learning', category: 'overlap', titles, moduleUrl: '/resources/published-pages/notes-v1/entry.mjs' },
    { id: 'legacy', destination: 'practice', category: 'overlap', titles, moduleUrl: '/resources/published-pages/notes-v1/entry.mjs' },
    { id: 'atlas', destination: 'learning', category: 'overlap', titles, moduleUrl: '/resources/published-pages/notes-v1/entry.mjs' },
  ])
})
