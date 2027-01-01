import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, useLocation } from 'react-router-dom'
import { readPublishedPageCatalog, type PublishedPageCatalog, type PublishedPageDestination, type PublishedPageEntry, type PublishedPagePrefs, type PublishedPageStatus } from './catalog'
import { publishedPagePath, publishedPagePatterns, type PublishedPageRouteParams } from './routes'

type PublishedPages = {
  byDestination: Record<PublishedPageDestination, Map<string, PublishedPageEntry[]>>
  status: PublishedPageStatus
  prefs: PublishedPagePrefs
  request: () => void
}

const PublishedPagesContext = createContext<PublishedPages | null>(null)
const publishedPagePaths = Object.values(publishedPagePatterns)

export function PublishedPagesProvider({ theme, children }: PropsWithChildren<{ theme: PublishedPagePrefs['theme'] }>) {
  const { i18n } = useTranslation()
  const language = i18n.resolvedLanguage === 'zh-CN' ? 'zh-CN' : 'en-US'
  const prefs = useMemo<PublishedPagePrefs>(() => ({ language, theme }), [language, theme])
  const { pathname } = useLocation()
  const [requested, setRequested] = useState(false)
  const [catalog, setCatalog] = useState<PublishedPageCatalog>()
  const needCatalog = requested || !!matchPath(pathname, { exact: true, path: publishedPagePaths })

  useEffect(() => {
    if (!needCatalog || catalog !== undefined) return
    const controller = new AbortController()
    void readPublishedPageCatalog(controller.signal).then((value) => {
      if (!controller.signal.aborted) setCatalog(value)
    })
    return () => controller.abort()
  }, [needCatalog, catalog])

  const byDestination = useMemo(() => {
    const placements = { practice: new Map<string, PublishedPageEntry[]>(), learning: new Map<string, PublishedPageEntry[]>() }
    if (Array.isArray(catalog)) for (const { id, destination, category, titles, moduleUrl } of catalog) {
      const categories = placements[destination]
      let pages = categories.get(category)
      if (!pages) categories.set(category, pages = [])
      pages.push({ id, name: titles[language], path: publishedPagePath(destination, category, id), moduleUrl })
    }
    return placements
  }, [catalog, language])

  return <PublishedPagesContext.Provider value={{
    byDestination, prefs,
    status: catalog === 'failed' ? 'failed' : catalog === undefined ? 'loading' : 'ready',
    request: () => setRequested(true),
  }}>{children}</PublishedPagesContext.Provider>
}

export function usePublishedPages(destination: PublishedPageDestination) {
  const catalog = useContext(PublishedPagesContext)
  if (!catalog) throw new Error('Published pages require PublishedPagesProvider')
  const { pathname } = useLocation()
  const route = matchPath<PublishedPageRouteParams>(pathname, { exact: true, path: publishedPagePatterns[destination] })?.params
  const { byDestination, prefs, request, status } = catalog
  return { route, pagesByCategory: byDestination[destination], prefs, request, status }
}
