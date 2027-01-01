import { useLayoutEffect, useRef, useState } from 'react'
import { Breadcrumb, Breadcrumbs, Button, Callout, Card, H1, Spinner } from '@blueprintjs/core'
import styled from '@emotion/styled'
import { useTranslation } from 'react-i18next'
import { useHistory } from 'react-router-dom'
import { contentWidth } from 'ui'
import type { PublishedPageDestination, PublishedPageEntry, PublishedPagePrefs, PublishedPageStatus } from './catalog'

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

const BreadcrumbNav = styled.nav`
  margin-bottom: 24px;

  @media (max-width: 520px) {
    margin-bottom: 16px;
  }
`

export function SectionBreadcrumb({ destination, trail }: { destination: PublishedPageDestination, trail: string[] }) {
  const history = useHistory()
  const [root, ...current] = trail
  const href = `/${destination}`
  return <BreadcrumbNav aria-label={root}>
    <Breadcrumbs items={[
      { text: root, href, onClick: (event) => {
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault()
          history.push(href)
        }
      } },
      ...current.map(text => ({ text })),
    ]} currentBreadcrumbRenderer={(props) => <span aria-current="page"><Breadcrumb {...props} current /></span>} />
  </BreadcrumbNav>
}

const LoadingState = styled.div`
  align-items: center;
  display: flex;
  gap: 8px;
`

function PageLoading() {
  const { t } = useTranslation()
  return <LoadingState role="status"><Spinner size={20} aria-hidden="true" />{t('publishedPages.loading')}</LoadingState>
}

function PageFailure() {
  const { t } = useTranslation()
  return <Callout role="alert" intent="danger">
    <p>{t('publishedPages.loadError')}</p>
    <Button onClick={() => window.location.reload()}>{t('publishedPages.retry')}</Button>
  </Callout>
}

type PageHandle = {
  update(prefs: PublishedPagePrefs): void
  destroy(): void
}

function isPageHandle(value: unknown): value is PageHandle {
  return typeof value === 'object' && value !== null
    && 'update' in value && typeof value.update === 'function'
    && 'destroy' in value && typeof value.destroy === 'function'
    && !('then' in value && typeof value.then === 'function')
}

function PageModule({ url, prefs, shareLocation }: { url: string, prefs: PublishedPagePrefs, shareLocation: boolean }) {
  const history = useHistory()
  const [status, setStatus] = useState<'loading' | 'mounted' | 'failed'>('loading')
  const rootRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<PageHandle>(null)
  const latestPrefs = useRef(prefs)
  useLayoutEffect(() => {
    latestPrefs.current = prefs
    handleRef.current?.update(prefs)
  }, [prefs])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const pathname = history.location.pathname
    let activation = 0
    let failed = false

    const mount = async () => {
      const current = ++activation
      const active = () => current === activation && (!shareLocation || history.location.pathname === pathname)
      try {
        // The operator publishes these modules separately from the Public build.
        const { render } = await import(/* @vite-ignore */ url) as { render?: unknown }
        if (!active()) return
        if (typeof render !== 'function') throw new Error('Missing published page render export')
        const input = { root, prefs: latestPrefs.current }
        const handle: unknown = shareLocation ? render({
          ...input,
          location: new URLSearchParams(history.location.search).get('location'),
          setLocation(value: string | null) {
            if (!active() || failed) return
            const address = history.location
            const query = new URLSearchParams(address.search)
            if (value === query.get('location')) return
            if (value === null) query.delete('location')
            else query.set('location', value)
            history.replace({ ...address, search: query.toString() })
          },
        }) : render(input)
        if (!isPageHandle(handle)) throw new Error('Invalid published page handle')
        handleRef.current = handle
        setStatus('mounted')
      } catch {
        if (!active()) return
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
  }, [history, url, shareLocation])

  if (status === 'failed') return <PageFailure />
  return <>
    {status === 'loading' && <PageLoading />}
    <div ref={rootRef} />
  </>
}

export function PublishedPage({ destination, trail, status, page, prefs }: {
  destination: PublishedPageDestination
  trail: string[]
  status: PublishedPageStatus
  page?: PublishedPageEntry
  prefs: PublishedPagePrefs
}) {
  const { t } = useTranslation()
  return <PageCard>
    <SectionBreadcrumb destination={destination} trail={trail} />
    <H1>{page?.name ?? t('publishedPages.title')}</H1>
    {status === 'loading' ? <PageLoading />
      : status === 'failed' ? <PageFailure />
        : page
          ? <PageModule key={page.path} url={page.moduleUrl} prefs={prefs} shareLocation={destination === 'learning'} />
          : <Callout role="status">{t('publishedPages.unavailable')}</Callout>}
  </PageCard>
}
