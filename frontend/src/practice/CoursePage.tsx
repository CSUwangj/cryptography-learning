import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Callout, Card, H1, Spinner } from '@blueprintjs/core'
import styled from '@emotion/styled'
import { useTranslation } from 'react-i18next'
import { contentWidth } from 'ui'
import { PracticeBreadcrumb } from './PracticeBreadcrumb'
import { usePracticeCatalog, type CoursePagePrefs } from './PracticeCatalog'

const PageCard = styled(Card)`
  box-sizing: border-box;
  margin: 0 auto;
  max-width: ${contentWidth}px;
  min-width: 0;
  overflow-wrap: anywhere;
  padding: 24px 28px;
  width: 100%;

  @media (max-width: 520px) {
    padding: 16px 12px;
  }
`

const LoadingState = styled.div`
  align-items: center;
  display: flex;
  gap: 8px;
`

function CourseLoading() {
  const { t } = useTranslation()
  return <LoadingState role="status"><Spinner size={20} aria-hidden="true" />{t('coursePages.loading')}</LoadingState>
}

function CourseFailure() {
  const { t } = useTranslation()
  return <Callout role="alert" intent="danger">
    <p>{t('coursePages.loadError')}</p>
    <Button onClick={() => window.location.reload()}>{t('coursePages.retry')}</Button>
  </Callout>
}

type CourseHandle = {
  update(prefs: CoursePagePrefs): void
  destroy(): void
}

function isCourseHandle(value: unknown): value is CourseHandle {
  return typeof value === 'object' && value !== null
    && 'update' in value && typeof value.update === 'function'
    && 'destroy' in value && typeof value.destroy === 'function'
    && !('then' in value && typeof value.then === 'function')
}

function CourseModule({ url, prefs }: { url: string, prefs: CoursePagePrefs }) {
  const [status, setStatus] = useState<'loading' | 'mounted' | 'failed'>('loading')
  const rootRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<CourseHandle>(null)
  const latestPrefs = useRef(prefs)
  useLayoutEffect(() => {
    latestPrefs.current = prefs
    handleRef.current?.update(prefs)
  }, [prefs])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    let activation = 0
    let failed = false

    const mount = async () => {
      const current = ++activation
      try {
        // The operator publishes these modules separately from the Public build.
        const { render } = await import(/* @vite-ignore */ url) as { render?: unknown }
        if (current !== activation) return
        if (typeof render !== 'function') throw new Error('Missing course page render export')
        const handle: unknown = render({ root, prefs: latestPrefs.current })
        if (!isCourseHandle(handle)) throw new Error('Invalid course page handle')
        handleRef.current = handle
        setStatus('mounted')
      } catch {
        if (current !== activation) return
        failed = true
        root.replaceChildren()
        setStatus('failed')
      }
    }
    const dispose = () => {
      activation++
      const handle = handleRef.current
      handleRef.current = null
      try {
        handle?.destroy()
      } finally {
        root.replaceChildren()
      }
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted && !failed) {
        setStatus('loading')
        void mount()
      }
    }

    // A document can leave without React unmounting, then return from the browser's back-forward cache.
    window.addEventListener('pagehide', dispose)
    window.addEventListener('pageshow', restore)
    void mount()
    return () => {
      window.removeEventListener('pagehide', dispose)
      window.removeEventListener('pageshow', restore)
      dispose()
    }
  }, [url])

  if (status === 'failed') return <CourseFailure />
  return <>
    {status === 'loading' && <CourseLoading />}
    <div ref={rootRef} />
  </>
}

export function CoursePage() {
  const { t } = useTranslation()
  const { courseTrail, courseStatus, selectedPage, prefs } = usePracticeCatalog()
  return <PageCard>
    <PracticeBreadcrumb segments={courseTrail} />
    <H1>{selectedPage?.name ?? t('coursePages.title')}</H1>
    {courseStatus === 'loading' ? <CourseLoading />
      : courseStatus === 'failed' ? <CourseFailure />
        : selectedPage
          ? <CourseModule key={selectedPage.path} url={selectedPage.moduleUrl} prefs={prefs} />
          : <Callout role="status">{t('coursePages.unavailable')}</Callout>}
  </PageCard>
}
