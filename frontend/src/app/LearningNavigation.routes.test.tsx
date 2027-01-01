import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryHistory } from 'history'
import { Router } from 'react-router-dom'
import { I18nextProvider } from 'react-i18next'
import { OverlaysProvider } from '@blueprintjs/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApolloClientProvider } from 'transport'
import { LearningNavigation } from 'learning'
import { PublishedPagesProvider } from '../published_pages'
import i18n from './i18n'

const catalogResponse = {
  data: {
    learning: {
      lessonCategories: [
        {
          id: 'fundamentals',
          name: [{ lang: 'en-US', text: 'Foundations' }, { lang: 'zh-CN', text: '基础知识' }],
          lessons: [{ id: 'xor', title: 'Exclusive OR' }],
        },
        {
          id: 'block-ciphers',
          name: [{ lang: 'en-US', text: 'Block ciphers' }, { lang: 'zh-CN', text: '分组密码' }],
          lessons: [{ id: 'aes-128', title: null }],
        },
      ],
    },
  },
}

const renderAt = (path: string) => {
  cleanup()
  document.body.replaceChildren()
  const history = createMemoryHistory({ initialEntries: [path] })
  render(
    <I18nextProvider i18n={i18n}>
      <Router history={history}>
        <OverlaysProvider>
          <ApolloClientProvider><PublishedPagesProvider theme="light"><LearningNavigation /></PublishedPagesProvider></ApolloClientProvider>
        </OverlaysProvider>
      </Router>
    </I18nextProvider>,
  )
  return history
}

describe('Learning Navigation routes (#104)', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('selects a category, keeps unavailable lessons reachable, and closes before navigation', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(catalogResponse), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))))

    const history = renderAt('/learning')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Learning' }))

    const navigation = await screen.findByRole('dialog', { name: 'Learning Navigation' })
    await user.click(within(navigation).getByRole('button', { name: 'Block ciphers' }))
    expect(within(navigation).getByRole('button', { name: 'Title unavailable (aes-128)' })).toBeInTheDocument()

    await user.click(within(navigation).getByRole('button', { name: 'Title unavailable (aes-128)' }))
    expect(history.location.pathname).toBe('/learning/aes-128')
    expect(screen.queryByRole('dialog', { name: 'Learning Navigation' })).not.toBeInTheDocument()
  })

  it('appends published pages in catalog order and selects their distinct page routes', async () => {
    await i18n.changeLanguage('en-US')
    const pages = [
      {
        id: 'xor', destination: 'learning', category: 'fundamentals',
        titles: { 'en-US': 'Zebra notes', 'zh-CN': '斑马笔记' }, module: 'notes/zebra.js',
      },
      {
        id: 'atlas', destination: 'learning', category: 'fundamentals',
        titles: { 'en-US': 'Atlas notes', 'zh-CN': '地图笔记' }, module: 'notes/atlas.js',
      },
    ]
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input)
      const path = new URL(url, 'http://localhost').pathname
      if (path === '/query') return Response.json(catalogResponse)
      if (path === '/resources/published-pages/catalog.json') return Response.json(pages)
      throw new Error(`Unexpected request: ${url}`)
    }))

    const history = renderAt('/learning/xor')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Learning > Foundations > Exclusive OR' }))
    const menu = within(await screen.findByRole('dialog', { name: 'Learning Navigation' }))
    expect(await menu.findByRole('button', { name: 'Zebra notes' })).toBeInTheDocument()
    expect(menu.getAllByRole('button', { name: /Exclusive OR|Zebra notes|Atlas notes/ }).map(item => item.textContent))
      .toEqual(['Exclusive OR', 'Zebra notes', 'Atlas notes'])
    await user.click(menu.getByRole('button', { name: 'Zebra notes' }))
    expect(history.location.pathname).toBe('/learning/fundamentals/pages/xor')
    act(() => history.replace('/learning/fundamentals/pages/xor?location=notebook%2Fdetail&ref=handout#notes'))
    await user.click(screen.getByRole('button', { name: 'Learning > Foundations > Zebra notes' }))
    const reopened = within(screen.getByRole('dialog', { name: 'Learning Navigation' }))
    expect(reopened.getByRole('button', { name: 'Zebra notes' })).toHaveAttribute('aria-pressed', 'true')
    expect(reopened.getByRole('button', { name: 'Exclusive OR' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(reopened.getByRole('button', { name: 'Zebra notes' }))
    expect(screen.queryByRole('dialog', { name: 'Learning Navigation' })).not.toBeInTheDocument()
    expect(history.location).toMatchObject({
      pathname: '/learning/fundamentals/pages/xor', search: '?location=notebook%2Fdetail&ref=handout', hash: '#notes',
    })
  })

  it('reopens on the current lesson category and clears browsing without a current lesson', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(catalogResponse), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))))

    const history = renderAt('/learning/xor')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Learning > Foundations > Exclusive OR' }))
    const navigation = await screen.findByRole('dialog', { name: 'Learning Navigation' })
    expect(within(navigation).getByRole('button', { name: 'Foundations' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(navigation).getByRole('button', { name: 'Exclusive OR' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(within(navigation).getByRole('button', { name: 'Block ciphers' }))
    await user.click(screen.getByRole('button', { name: 'Learning > Foundations > Exclusive OR' }))
    history.push('/learning')
    await user.click(await screen.findByRole('button', { name: 'Learning' }))
    const reopened = await screen.findByRole('dialog', { name: 'Learning Navigation' })
    expect(reopened).toHaveTextContent('Select a Lesson category')
  })
})
