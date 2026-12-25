import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import i18n from '../src/app/i18n'

const LearningDemo = lazy(() => import('./LearningDemo').then((module) => ({ default: module.LearningDemo })))

const { pathname, search } = window.location
const params = new URLSearchParams(search)
const requestedLanguage = params.get('lang')
const prototype = params.get('prototype')
const hadPrototypeOverride = prototype === 'shell' || prototype === 'ui-optimization'
if (hadPrototypeOverride || (pathname !== '/learning' && !pathname.startsWith('/learning/'))) {
  const catalog = new URL('/learning', window.location.origin)
  if (requestedLanguage) catalog.searchParams.set('lang', requestedLanguage)
  window.history.replaceState(null, '', catalog)
}

if (requestedLanguage) await i18n.changeLanguage(requestedLanguage)

createRoot(document.getElementById('root')!).render(
  <Suspense fallback={<div role="status" aria-busy="true" />}><LearningDemo /></Suspense>,
)
