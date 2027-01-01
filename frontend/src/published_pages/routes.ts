import { generatePath } from 'react-router-dom'
import type { PublishedPageDestination } from './catalog'

export const publishedPagePatterns = {
  practice: '/practice/:category/pages/:page',
  learning: '/learning/:category/pages/:page',
} as const

export type PublishedPageRouteParams = { category: string, page: string }

export function publishedPageCategorySegment(category: string) {
  if (/^[A-Za-z0-9_-]+$/.test(category)) return category
  // Use a disjoint URL-safe form so BrowserRouter never interprets literal percent escapes.
  let segment = '~'
  for (const byte of new TextEncoder().encode(category)) segment += byte.toString(16).padStart(2, '0')
  return segment
}

export function publishedPagePath(destination: PublishedPageDestination, category: string, page: string) {
  return generatePath(publishedPagePatterns[destination], { category: publishedPageCategorySegment(category), page })
}
