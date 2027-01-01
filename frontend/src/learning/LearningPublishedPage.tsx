import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { PublishedPage } from '../published_pages'
import { useLearningPlacement } from './publishedPagePlacement'

function PageWithTitle() {
  const { trail, status, page, prefs } = useLearningPlacement()
  const title = trail.join(' > ')
  useEffect(() => {
    const previousTitle = document.title
    document.title = title
    return () => { document.title = previousTitle }
  }, [title])

  return <PublishedPage destination="learning" trail={trail} status={status} page={page} prefs={prefs} />
}

export function LearningPublishedPage() {
  const { pathname } = useLocation()
  // A pending locale query can reuse category data within this route, but not on a different page.
  return <PageWithTitle key={pathname} />
}
