import { useTranslation } from 'react-i18next'
import { publishedPageCategorySegment, usePublishedPages, type PublishedPageStatus } from '../published_pages'
import { useLearningCatalog } from './data'
import type { LearningCategory } from './domain'

export const categoryName = (category: LearningCategory, language: string): string =>
  category.names.find(({ language: itemLanguage }) => itemLanguage === language)?.text
    ?? category.names.find(({ language: itemLanguage }) => itemLanguage === 'en-US')?.text
    ?? category.id

export function useLearningPlacement(browse = false) {
  const { t } = useTranslation()
  const publishedPages = usePublishedPages('learning')
  const { route, pagesByCategory, prefs } = publishedPages
  const catalog = useLearningCatalog(!browse && !route, !!route)
  const categories = catalog.categories ?? []
  const category = route && categories.find(({ id }) => publishedPageCategorySegment(id) === route.category)
  const page = category && pagesByCategory.get(category.id)?.find(({ id }) => id === route?.page)
  const root = t('nav.learning')
  const trail = route
    ? [root, category ? categoryName(category, prefs.language) : route.category, page?.name ?? route.page]
    : [root]
  const status: PublishedPageStatus = publishedPages.status === 'failed' || (!category && catalog.error) ? 'failed'
    : publishedPages.status === 'loading' || (!category && catalog.loading) ? 'loading' : 'ready'
  return { categories, catalog, category, page, status, trail, pagesByCategory, prefs, request: publishedPages.request }
}
