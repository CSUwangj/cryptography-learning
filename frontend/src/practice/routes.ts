import { generatePath } from 'react-router-dom'

export const LAB_PATTERN = '/practice/:category/:lab'
export const COURSE_PAGE_PATTERN = '/practice/:category/pages/:page'

export type CoursePageRouteParams = {
  category: string
  page: string
}

export function courseCategorySegment(category: string) {
  if (/^[A-Za-z0-9_-]+$/.test(category)) return category
  // Use a disjoint URL-safe form so BrowserRouter never interprets a category's literal percent escapes.
  let segment = '~'
  for (const byte of new TextEncoder().encode(category)) segment += byte.toString(16).padStart(2, '0')
  return segment
}

export function coursePagePath({ category, page }: CoursePageRouteParams) {
  return generatePath(COURSE_PAGE_PATTERN, { category: courseCategorySegment(category), page })
}

export type LabRouteParams = {
  category: string
  lab: string
}

export function labPath(params: LabRouteParams) {
  try {
    return generatePath(LAB_PATTERN, params)
  } catch (e) {
    console.error(e)
    return '/'
  }
}
