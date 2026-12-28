import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, useLocation } from 'react-router-dom'
import { usePracticeMenu } from './data'
import type { PracticeMenuCategory } from './domain'
import { COURSE_PAGE_PATTERN, LAB_PATTERN, courseCategorySegment, coursePagePath, type CoursePageRouteParams, type LabRouteParams } from './routes'

const COURSE_LOCATION = '/resources/course-pages/'
const pageId = /^[A-Za-z0-9_-]+$/
const relativeModule = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:js|mjs)$/

type CourseLanguage = 'en-US' | 'zh-CN'
export type CoursePagePrefs = Readonly<{ language: CourseLanguage, theme: 'light' | 'dark' }>
type Registration = {
  id: string
  category: string
  englishTitle: string
  chineseTitle: string
  moduleUrl: string
}

type Catalog = Registration[] | 'failed'
type CatalogCategory = PracticeMenuCategory & { pages: { id: string, name: string, path: string, moduleUrl: string }[] }
type PracticeCatalog = {
  categories: CatalogCategory[]
  loading: boolean
  error: boolean
  lab?: LabRouteParams
  courseTrail?: string[]
  currentCategory?: CatalogCategory
  selectedPage?: CatalogCategory['pages'][number]
  courseStatus: 'failed' | 'loading' | 'ready'
  prefs: CoursePagePrefs
  onMenuOpenChange: (open: boolean) => void
}

const PracticeCatalogContext = createContext<PracticeCatalog | null>(null)
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

async function readCatalog(signal: AbortSignal): Promise<Catalog> {
  try {
    const response = await fetch(`${COURSE_LOCATION}catalog.json`, { cache: 'no-cache', redirect: 'error', signal })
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
      const { id, category, titles, module } = row
      if (typeof id !== 'string' || !pageId.test(id) || duplicates.has(id)) continue
      if (typeof category !== 'string' || typeof module !== 'string' || !relativeModule.test(module)) continue
      if (!isObject(titles)) continue
      const englishTitle = titles['en-US']
      const chineseTitle = titles['zh-CN']
      if (typeof englishTitle !== 'string' || !englishTitle.trim() || typeof chineseTitle !== 'string' || !chineseTitle.trim()) continue
      pages.push({ id, category, englishTitle, chineseTitle, moduleUrl: COURSE_LOCATION + module })
    }
    return pages
  } catch {
    return 'failed'
  }
}

export function PracticeCatalogProvider({ theme, children }: PropsWithChildren<{ theme: CoursePagePrefs['theme'] }>) {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage === 'zh-CN' ? 'zh-CN' : 'en-US'
  const prefs = useMemo<CoursePagePrefs>(() => ({ language, theme }), [language, theme])
  const { pathname } = useLocation()
  const lab = matchPath<LabRouteParams>(pathname, { exact: true, path: LAB_PATTERN })?.params
  const course = matchPath<CoursePageRouteParams>(pathname, { exact: true, path: COURSE_PAGE_PATTERN })?.params
  const [menuOpened, setMenuOpened] = useState(false)
  const [catalog, setCatalog] = useState<Catalog>()
  const { categories, loading, error } = usePracticeMenu(i18n.language, menuOpened || !!lab || !!course)
  const needCatalog = menuOpened || !!course

  useEffect(() => {
    if (!needCatalog || catalog !== undefined) return
    const controller = new AbortController()
    void readCatalog(controller.signal).then((value) => {
      if (!controller.signal.aborted) setCatalog(value)
    })
    return () => controller.abort()
  }, [needCatalog, catalog])

  const categoriesWithPages = useMemo(() => categories.map((category) => ({
    ...category,
    pages: Array.isArray(catalog)
      ? catalog.filter((page) => page.category === category.id).map((page) => ({
        id: page.id,
        name: language === 'zh-CN' ? page.chineseTitle : page.englishTitle,
        path: coursePagePath({ category: category.id, page: page.id }),
        moduleUrl: page.moduleUrl,
      }))
      : [],
  })), [categories, catalog, language])
  const currentCategory = categoriesWithPages.find(({ id }) =>
    course ? courseCategorySegment(id) === course.category : id === lab?.category)
  const selectedPage = currentCategory?.pages.find(({ id }) => id === course?.page)
  const value: PracticeCatalog = {
    categories: categoriesWithPages, loading, error, lab, currentCategory, selectedPage,
    courseTrail: course && [t('nav.practice'), currentCategory?.name ?? course.category, selectedPage?.name ?? course.page],
    courseStatus: error || catalog === 'failed' ? 'failed' : loading || catalog === undefined ? 'loading' : 'ready',
    prefs,
    onMenuOpenChange: (open) => { if (open) setMenuOpened(true) },
  }
  return <PracticeCatalogContext.Provider value={value}>{children}</PracticeCatalogContext.Provider>
}

export function usePracticeCatalog() {
  const catalog = useContext(PracticeCatalogContext)
  if (!catalog) throw new Error('Practice requires PracticeCatalogProvider')
  return catalog
}
