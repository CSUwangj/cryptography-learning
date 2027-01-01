import { createContext, useContext, useMemo, useState, type PropsWithChildren } from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, useLocation } from 'react-router-dom'
import { publishedPageCategorySegment, usePublishedPages, type PublishedPageEntry, type PublishedPagePrefs, type PublishedPageStatus } from '../published_pages'
import { usePracticeMenu } from './data'
import type { PracticeMenuCategory } from './domain'
import { LAB_PATTERN, type LabRouteParams } from './routes'

type CatalogCategory = PracticeMenuCategory & { pages: PublishedPageEntry[] }
type PracticeCatalog = {
  categories: CatalogCategory[]
  loading: boolean
  error: boolean
  lab?: LabRouteParams
  pageTrail?: string[]
  currentCategory?: CatalogCategory
  selectedPage?: PublishedPageEntry
  pageStatus: PublishedPageStatus
  prefs: PublishedPagePrefs
  onMenuOpenChange: (open: boolean) => void
}
const PracticeCatalogContext = createContext<PracticeCatalog | null>(null)

export function PracticeCatalogProvider({ children }: PropsWithChildren) {
  const { t, i18n } = useTranslation()
  const { pathname } = useLocation()
  const { route, pagesByCategory, prefs, status, request } = usePublishedPages('practice')
  const lab = matchPath<LabRouteParams>(pathname, { exact: true, path: LAB_PATTERN })?.params
  const [menuOpened, setMenuOpened] = useState(false)
  const { categories, loading, error } = usePracticeMenu(i18n.language, menuOpened || !!lab || !!route)
  const categoriesWithPages = useMemo(() => categories.map(category => ({
    ...category, pages: pagesByCategory.get(category.id) ?? [],
  })), [categories, pagesByCategory])
  const currentCategory = categoriesWithPages.find(({ id }) =>
    route ? publishedPageCategorySegment(id) === route.category : id === lab?.category)
  const selectedPage = currentCategory?.pages.find(({ id }) => id === route?.page)
  const pageStatus = error || status === 'failed' ? 'failed' : loading ? 'loading' : status
  const value: PracticeCatalog = {
    categories: categoriesWithPages, loading, error, lab, currentCategory, selectedPage, prefs, pageStatus,
    pageTrail: route && [t('nav.practice'), currentCategory?.name ?? route.category, selectedPage?.name ?? route.page],
    onMenuOpenChange(open: boolean) {
      if (open) {
        setMenuOpened(true)
        request()
      }
    },
  }
  return <PracticeCatalogContext.Provider value={value}>{children}</PracticeCatalogContext.Provider>
}

export function usePracticeCatalog() {
  const catalog = useContext(PracticeCatalogContext)
  if (!catalog) throw new Error('Practice requires PracticeCatalogProvider')
  return catalog
}
