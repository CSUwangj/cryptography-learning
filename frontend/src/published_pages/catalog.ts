const publishedPageRoot = '/resources/published-pages/'
const pageId = /^[A-Za-z0-9_-]+$/
const relativeModule = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:js|mjs)$/

export type PublishedPageDestination = 'practice' | 'learning'
export type PublishedPageLanguage = 'en-US' | 'zh-CN'
export type PublishedPagePrefs = Readonly<{ language: PublishedPageLanguage, theme: 'light' | 'dark' }>
export type PublishedPageStatus = 'failed' | 'loading' | 'ready'
export type PublishedPageEntry = { id: string, name: string, path: string, moduleUrl: string }
type Registration = {
  id: string
  destination: PublishedPageDestination
  category: string
  titles: Record<PublishedPageLanguage, string>
  moduleUrl: string
}

export type PublishedPageCatalog = Registration[] | 'failed'
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function hasLocalizedTitles(value: unknown): value is Record<PublishedPageLanguage, string> {
  if (!isObject(value)) return false
  const english = value['en-US']
  const chinese = value['zh-CN']
  return typeof english === 'string' && !!english.trim() && typeof chinese === 'string' && !!chinese.trim()
}

export async function readPublishedPageCatalog(signal: AbortSignal): Promise<PublishedPageCatalog> {
  try {
    const response = await fetch(`${publishedPageRoot}catalog.json`, { cache: 'no-cache', redirect: 'error', signal })
    if (!response.ok) return 'failed'
    const rows: unknown = await response.json()
    if (!Array.isArray(rows)) return 'failed'

    const seen = new Set<string>()
    const duplicates = new Set<string>()
    for (const row of rows as unknown[]) {
      if (!isObject(row) || typeof row.id !== 'string') continue
      if (seen.has(row.id)) duplicates.add(row.id)
      seen.add(row.id)
    }

    const pages: Registration[] = []
    for (const row of rows as unknown[]) {
      if (!isObject(row)) continue
      const { id, destination = 'practice', category, titles, module } = row
      if (typeof id !== 'string' || !pageId.test(id) || duplicates.has(id)) continue
      if (destination !== 'practice' && destination !== 'learning') continue
      if (typeof category !== 'string' || typeof module !== 'string' || !relativeModule.test(module)) continue
      if (!hasLocalizedTitles(titles)) continue
      pages.push({ id, destination, category, titles, moduleUrl: publishedPageRoot + module })
    }
    return pages
  } catch {
    return 'failed'
  }
}
