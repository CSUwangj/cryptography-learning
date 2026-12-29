import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryHistory, type MemoryHistory } from 'history'
import { Router } from 'react-router-dom'
import { I18nextProvider } from 'react-i18next'
import { OverlaysProvider } from '@blueprintjs/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApolloClientProvider } from 'transport'
import i18n from './i18n'
import { Routes } from './routes'

const boardResponse = {
  data: {
    completionBoard: {
      courseRunId: 'spring-2026',
      students: [
        {
          studentId: 'alice',
          completions: [{ labId: 'caesar', completedAt: '2026-10-12T08:15:30Z' }],
        },
        {
          studentId: 'bob',
          completions: [
            { labId: 'affine', completedAt: '2026-10-11T08:15:30Z' },
            { labId: 'caesar', completedAt: '2026-10-12T08:15:30Z' },
          ],
        },
      ],
    },
  },
}

const emptyBoardResponse = {
  data: {
    completionBoard: {
      courseRunId: 'empty-run',
      students: [],
    },
  },
}

const historicalBoardResponse = {
  data: {
    completionBoard: {
      ...boardResponse.data.completionBoard,
      courseRunId: 'fall-2025',
    },
  },
}

const historicalEmptyBoardResponse = {
  data: {
    completionBoard: {
      courseRunId: 'fall-2025',
      students: [],
    },
  },
}

const filterBoardResponse = {
  data: {
    completionBoard: {
      courseRunId: 'spring-2026',
      students: [
        {
          studentId: '20261234',
          completions: [
            { labId: 'affine', completedAt: '2026-10-02T09:15:30Z' },
            { labId: 'caesar', completedAt: '2026-10-06T11:20:00Z' },
            { labId: 'vigenere', completedAt: '2026-10-04T14:00:00Z' },
          ],
        },
        {
          studentId: '20264567',
          completions: [
            { labId: 'affine', completedAt: '2026-10-02T09:15:30Z' },
            { labId: 'caesar', completedAt: '2026-10-05T10:00:00Z' },
            { labId: 'xor', completedAt: '2026-10-05T12:00:00Z' },
          ],
        },
        {
          studentId: '20267890',
          completions: [
            { labId: 'affine', completedAt: '2026-10-05T08:00:00Z' },
            { labId: 'caesar', completedAt: '2026-10-04T10:00:00Z' },
            { labId: 'vigenere', completedAt: '2026-10-05T14:00:00Z' },
          ],
        },
        {
          studentId: '99202612',
          completions: [
            { labId: 'affine', completedAt: '2026-10-01T08:15:30Z' },
            { labId: 'caesar', completedAt: '2026-10-03T09:00:00Z' },
            { labId: 'rsa', completedAt: '2026-10-08T12:00:00Z' },
            { labId: 'xor', completedAt: '2026-10-01T12:00:00Z' },
          ],
        },
      ],
    },
  },
}

const revalidatedBoardResponse = {
  data: {
    completionBoard: {
      courseRunId: 'spring-2026',
      students: [
        ...filterBoardResponse.data.completionBoard.students,
        {
          studentId: '20260000',
          completions: [
            { labId: 'affine', completedAt: '2026-09-01T08:00:00Z' },
            { labId: 'sha', completedAt: '2026-09-01T09:00:00Z' },
          ],
        },
      ],
    },
  },
}

type RuntimeConfigWindow = Window & {
  __COMPLETION_RUNTIME_CONFIG__?: { defaultUserIdFilter?: string }
}

const setRuntimeDefault = (value: string | undefined) => {
  const runtimeWindow = window as RuntimeConfigWindow
  if (value === undefined) {
    delete runtimeWindow.__COMPLETION_RUNTIME_CONFIG__
  } else {
    runtimeWindow.__COMPLETION_RUNTIME_CONFIG__ = { defaultUserIdFilter: value }
  }
}

const readBlobText = async (blob: Blob) => {
  const { promise, resolve, reject } = Promise.withResolvers<ArrayBuffer>()
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result as ArrayBuffer)
  reader.onerror = () => reject(reader.error)
  reader.readAsArrayBuffer(blob)
  const bytes = new Uint8Array(await promise)
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
}

const setFilterValue = (input: HTMLElement, value: string) => {
  input.textContent = value
  fireEvent.input(input)
}

const selectFilterRange = (input: HTMLElement, start: number, end: number) => {
  const selection = window.getSelection()
  if (!selection) throw new Error('selection unavailable')
  const range = document.createRange()
  const textNode = input.firstChild
  if (textNode && textNode.nodeType === Node.TEXT_NODE) {
    range.setStart(textNode, start)
    range.setEnd(textNode, end)
  } else {
    range.setStart(input, 0)
    range.collapse(true)
  }
  selection.removeAllRanges()
  selection.addRange(range)
}

const selectFilterContents = (input: HTMLElement) => {
  const selection = window.getSelection()
  if (!selection) throw new Error('selection unavailable')
  const range = document.createRange()
  range.selectNodeContents(input)
  selection.removeAllRanges()
  selection.addRange(range)
}

const pasteFilterValue = (input: HTMLElement, value: string) => {
  const event = createEvent.paste(input, {
    clipboardData: {
      getData: (type: string) => type === 'text/plain' ? value : '',
    },
  })
  fireEvent(input, event)
  return event
}

const filterCaretOffset = (input: HTMLElement) => {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return -1
  const range = selection.getRangeAt(0)
  const prefix = document.createRange()
  prefix.selectNodeContents(input)
  prefix.setEnd(range.startContainer, range.startOffset)
  return prefix.toString().length
}

const stubBoardFetch = (response: unknown) => {
  const fetchMock = vi.fn().mockImplementation(() =>
    Promise.resolve(new Response(JSON.stringify(response), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const renderAt = (path: string, history?: MemoryHistory) => {
  const routerHistory =
    history ?? createMemoryHistory({ initialEntries: [path] })
  const view = render(
    <I18nextProvider i18n={i18n}>
      <Router history={routerHistory}>
        <OverlaysProvider>
          <ApolloClientProvider>
            <Routes />
          </ApolloClientProvider>
        </OverlaysProvider>
      </Router>
    </I18nextProvider>,
  )
  return { ...view, history: routerHistory }
}

describe('Completion Records routes (#48)', () => {
  afterEach(() => {
    setRuntimeDefault(undefined)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('renders the Completion Records matrix for the configured Course Run at /completion', async () => {
    await i18n.changeLanguage('en-US')
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(boardResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion')

    expect(
      await screen.findByRole('heading', { name: 'Completion Records' }, { timeout: 5000 }),
    ).toBeInTheDocument()

    const table = await screen.findByRole('table')
    expect(await screen.findByRole('button', { name: 'Export CSV' })).toBeEnabled()
    expect(within(table).getByRole('rowheader', { name: 'alice' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'User ID' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'affine' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'caesar' })).toBeInTheDocument()
    expect(within(table).getAllByLabelText(/^Recorded/).length).toBeGreaterThan(0)
    expect(within(table).getAllByText('Not recorded').length).toBeGreaterThan(0)
    const recordedMarker = within(table).getAllByLabelText(/^Recorded/)[0]
    recordedMarker.focus()
    const expectedTime = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(new Date('2026-10-12T08:15:30Z'))
    expect(
      await screen.findByText(`Completion Time: ${expectedTime}`),
    ).toBeInTheDocument()
    expect(table).not.toHaveTextContent('2026-10-12T08:15:30Z')
    expect(
      screen.getByText(/These records are unofficial/),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /A cell showing — means there is no online completion record for that Lab\./,
      ),
    ).toBeInTheDocument()
    const totals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(totals).getByRole('group', { name: 'Users: 2' })).toBeInTheDocument()
    expect(within(totals).getByRole('group', { name: 'Observed Labs: 2' })).toBeInTheDocument()
    expect(
      within(totals).getByRole('group', { name: 'Completion Records: 3' }),
    ).toBeInTheDocument()
    expect(within(totals).getAllByRole('group')).toHaveLength(3)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(String(init.body)) as {
      variables?: Record<string, unknown>
    }
    expect(body.variables?.courseRunId ?? null).toBeNull()
  })

  it('passes a known historical Course Run ID from /completion/:courseRunId', async () => {
    await i18n.changeLanguage('en-US')
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            completionBoard: {
              courseRunId: 'fall-2025',
              students: [
                {
                  studentId: 'carol',
                  completions: [
                    { labId: 'rsa', completedAt: '2026-10-12T08:15:30Z' },
                  ],
                },
              ],
            },
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion/fall-2025')

    expect(
      await screen.findByRole('heading', { name: 'Completion Records' }),
    ).toBeInTheDocument()
    expect(await screen.findByText(/fall-2025/)).toBeInTheDocument()
    expect(await screen.findByRole('rowheader', { name: 'carol' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Export CSV' })).toBeEnabled()

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(String(init.body)) as {
      variables?: Record<string, unknown>
    }
    expect(body.variables?.courseRunId).toBe('fall-2025')
  })

  it.each([
    {
      name: 'initial loading',
      fetch: () => new Promise<Response>(() => undefined),
      waitFor: () => screen.findByRole('status', { name: 'Loading Completion Records' }),
    },
    {
      name: 'initial failure',
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
      waitFor: () => screen.findByText('Unable to load Completion Records.'),
    },
    {
      name: 'malformed data',
      fetch: () => Promise.resolve(new Response(JSON.stringify({
        data: { completionBoard: { courseRunId: '', students: [] } },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })),
      waitFor: () => screen.findByText('Unable to load Completion Records.'),
    },
    {
      name: 'empty data',
      fetch: () => Promise.resolve(new Response(JSON.stringify(emptyBoardResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })),
      waitFor: () => screen.findByText('No Completion Records for empty-run'),
    },
  ])('disables Export CSV on historical route for $name', async ({ fetch, waitFor: waitForState }) => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal('fetch', vi.fn(fetch))

    renderAt('/completion/fall-2025')

    await waitForState()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('removes peer-level Completion Records navigation', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(boardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )

    renderAt('/')

    expect(
      await screen.findByRole('button', { name: 'Practice' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Completion Records' })).not.toBeInTheDocument()
  })

  it('renders Completion Records copy in zh-CN', async () => {
    await i18n.changeLanguage('zh-CN')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(boardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )

    renderAt('/completion')

    expect(
      await screen.findByRole('heading', { name: '完成记录' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: '实践 > 完成记录' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/这些记录为非正式记录/),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/显示 — 的单元格表示没有该实验的在线完成记录。/),
    ).toBeInTheDocument()
    const zhTable = await screen.findByRole('table')
    expect(within(zhTable).getByRole('columnheader', { name: '用户 ID' })).toBeInTheDocument()
    const recordedMarker = (await screen.findAllByLabelText(/^已记录/))[0]
    recordedMarker.focus()
    expect(await screen.findByText(/^完成时间：/)).toBeInTheDocument()
    const totals = screen.getByRole('group', { name: '完成记录总计' })
    expect(within(totals).getByRole('group', { name: '用户：2' })).toBeInTheDocument()
    expect(within(totals).getByRole('group', { name: '已观察实验：2' })).toBeInTheDocument()
    expect(within(totals).getByRole('group', { name: '完成记录：3' })).toBeInTheDocument()
  })

  it('shows a localized empty state when the board has no students', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(emptyBoardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )

    renderAt('/completion')

    expect(
      await screen.findByText('No Completion Records for empty-run'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Course Run/)).toBeInTheDocument()
    expect(
      screen.getByText(/These records are unofficial/),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /A cell showing — means there is no online completion record for that Lab\./,
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('shows an accessible busy state while loading without cached data', async () => {
    await i18n.changeLanguage('en-US')
    let resolveFetch: ((value: Response) => void) | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve
          }),
      ),
    )

    renderAt('/completion')

    expect(
      await screen.findByRole('status', { name: 'Loading Completion Records' }),
    ).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('heading', { name: 'Completion Records' })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    resolveFetch?.(
      new Response(JSON.stringify(boardResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    expect(
      await screen.findByRole('heading', { name: 'Completion Records' }),
    ).toBeInTheDocument()
  })

  it('renders the shared Not Found page for unknown client routes', async () => {
    await i18n.changeLanguage('en-US')
    renderAt('/no-such-page')

    expect(
      await screen.findByRole('heading', { name: 'Not Found' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('The page you requested could not be found.'),
    ).toBeInTheDocument()
  })

  it('maps COMPLETION_NOT_CONFIGURED to the shared Not Found page', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            errors: [
              {
                message: 'Completion is not configured',
                extensions: { code: 'COMPLETION_NOT_CONFIGURED' },
              },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      ),
    )

    renderAt('/completion')

    expect(
      await screen.findByRole('heading', { name: 'Not Found' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Completion is not configured/)).not.toBeInTheDocument()
  })

  it('maps INVALID_COURSE_RUN_ID to the shared Not Found page', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            errors: [
              {
                message: 'bad id detail',
                extensions: { code: 'INVALID_COURSE_RUN_ID' },
              },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      ),
    )

    renderAt('/completion/not-a-valid-id')

    expect(
      await screen.findByRole('heading', { name: 'Not Found' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/bad id detail/)).not.toBeInTheDocument()
  })

  it('shows a generic Completion Records error with Retry for COMPLETION_UNAVAILABLE', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            errors: [
              {
                message: 'sqlite locked details',
                extensions: { code: 'COMPLETION_UNAVAILABLE' },
              },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      ),
    )

    renderAt('/completion')

    expect(
      await screen.findByText('Unable to load Completion Records.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Completion Records' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Retry' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/sqlite locked details/)).not.toBeInTheDocument()
  })

  it('shows a generic error for an initial network failure', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    renderAt('/completion')

    expect(
      await screen.findByText('Unable to load Completion Records.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument()
  })

  it('shows a generic error for an unknown GraphQL error code', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            errors: [
              {
                message: 'mystery boom',
                extensions: { code: 'SOMETHING_NEW' },
              },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      ),
    )

    renderAt('/completion')

    expect(
      await screen.findByText('Unable to load Completion Records.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/mystery boom/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('shows a generic error for malformed Completion Board data', async () => {
    await i18n.changeLanguage('en-US')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            data: {
              completionBoard: {
                courseRunId: '',
                students: [
                  {
                    studentId: 'alice',
                    completions: [
                      { labId: 'caesar', completedAt: 'not-a-time' },
                    ],
                  },
                ],
              },
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      ),
    )

    renderAt('/completion')

    expect(
      await screen.findByText('Unable to load Completion Records.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('keeps the matrix visible and announces refresh when cached data is revalidated', async () => {
    await i18n.changeLanguage('en-US')
    const history = createMemoryHistory({ initialEntries: ['/completion'] })
    let resolveRefresh: ((value: Response) => void) | undefined
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(boardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve
          }),
      )
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion', history)

    expect(await screen.findByRole('rowheader', { name: 'alice' })).toBeInTheDocument()

    history.push('/')
    await screen.findByRole('button', { name: 'Practice' })
    history.push('/completion')

    expect(await screen.findByRole('rowheader', { name: 'alice' })).toBeInTheDocument()
    expect(
      await screen.findByRole('status', { name: 'Refreshing Completion Records' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    resolveRefresh?.(
      new Response(JSON.stringify(boardResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await waitFor(() => {
      expect(
        screen.queryByRole('status', { name: 'Refreshing Completion Records' }),
      ).not.toBeInTheDocument()
    })
  })

  it('keeps an empty board visible and announces refresh when cached data is revalidated', async () => {
    await i18n.changeLanguage('en-US')
    const history = createMemoryHistory({ initialEntries: ['/completion'] })
    let resolveRefresh: ((value: Response) => void) | undefined
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(emptyBoardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve
          }),
      )
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion', history)

    expect(
      await screen.findByText('No Completion Records for empty-run'),
    ).toBeInTheDocument()

    history.push('/')
    await screen.findByRole('button', { name: 'Practice' })
    history.push('/completion')

    expect(
      await screen.findByText('No Completion Records for empty-run'),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('status', { name: 'Refreshing Completion Records' }),
    ).toBeInTheDocument()

    resolveRefresh?.(
      new Response(JSON.stringify(emptyBoardResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await waitFor(() => {
      expect(
        screen.queryByRole('status', { name: 'Refreshing Completion Records' }),
      ).not.toBeInTheDocument()
    })
  })

  it('keeps the matrix and shows a stale warning when refresh fails', async () => {
    await i18n.changeLanguage('en-US')
    const history = createMemoryHistory({ initialEntries: ['/completion'] })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(boardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion', history)

    expect(await screen.findByRole('rowheader', { name: 'alice' })).toBeInTheDocument()

    history.push('/')
    await screen.findByRole('button', { name: 'Practice' })
    history.push('/completion')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Records may be out of date',
    )
    expect(screen.getByRole('rowheader', { name: 'alice' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('disables Export CSV during and after a failed historical refresh', async () => {
    await i18n.changeLanguage('en-US')
    const history = createMemoryHistory({ initialEntries: ['/completion/fall-2025'] })
    let rejectRefresh: ((reason?: unknown) => void) | undefined
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(historicalBoardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockImplementationOnce(
        () => new Promise<Response>((_resolve, reject) => {
          rejectRefresh = reject
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion/fall-2025', history)
    expect(await screen.findByRole('rowheader', { name: 'alice' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()

    history.push('/')
    await screen.findByRole('button', { name: 'Practice' })
    history.push('/completion/fall-2025')

    expect(
      await screen.findByRole('status', { name: 'Refreshing Completion Records' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    rejectRefresh?.(new TypeError('Failed to fetch'))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Records may be out of date',
    )
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('keeps an empty board and shows a stale warning when refresh fails', async () => {
    await i18n.changeLanguage('en-US')
    const history = createMemoryHistory({ initialEntries: ['/completion'] })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(emptyBoardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion', history)

    expect(
      await screen.findByText('No Completion Records for empty-run'),
    ).toBeInTheDocument()

    history.push('/')
    await screen.findByRole('button', { name: 'Practice' })
    history.push('/completion')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Records may be out of date',
    )
    expect(
      screen.getByText('No Completion Records for empty-run'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('keeps a historical empty board and disables Export CSV after refresh failure', async () => {
    await i18n.changeLanguage('en-US')
    const history = createMemoryHistory({ initialEntries: ['/completion/fall-2025'] })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(historicalEmptyBoardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion/fall-2025', history)
    expect(await screen.findByText('No Completion Records for fall-2025')).toBeInTheDocument()

    history.push('/')
    await screen.findByRole('button', { name: 'Practice' })
    history.push('/completion/fall-2025')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Records may be out of date',
    )
    expect(screen.getByText('No Completion Records for fall-2025')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('filters displayed rows and totals using the configured runtime default', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026\\d{4}$')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')

    expect(
      await screen.findByRole('rowheader', { name: '20261234' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: '20264567' })).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: '20267890' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()

    const filter = screen.getByRole('region', { name: 'User filter' })
    expect(within(filter).getByLabelText('Filter by User ID').textContent)
      .toBe('^2026\\d{4}$')
    expect(
      within(filter).getByLabelText('Active filter: ^2026\\d{4}$'),
    ).toBeInTheDocument()
    expect(within(filter).getByText('Showing 3 of 4 users')).toBeInTheDocument()
    const toggle = within(filter).getByRole('button', { name: 'Show filter' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    const totals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(totals).getByRole('group', { name: 'Users: 3' })).toBeInTheDocument()
    expect(within(totals).getByRole('group', { name: 'Observed Labs: 4' })).toBeInTheDocument()
    expect(
      within(totals).getByRole('group', { name: 'Completion Records: 9' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
  })

  it('marks per-Lab earliest completion within displayed rows and switches the header style', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026\\d{4}$')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')

    expect(
      await screen.findByRole('rowheader', { name: '20261234' }),
    ).toBeInTheDocument()
    const table = screen.getByRole('table')
    const rowFor = (studentId: string) => {
      const header = within(table).getByRole('rowheader', { name: studentId })
      const row = header.closest('tr')
      if (!row) throw new Error(`missing row for ${studentId}`)
      return row
    }
    const earliestLabel = 'Recorded: earliest completion in this Lab'
    const cellLabels = (studentId: string) => within(rowFor(studentId))
      .getAllByRole('cell')
      .map((cell) => cell.querySelector('[aria-label]')?.getAttribute('aria-label') ?? null)

    expect(cellLabels('20261234')).toEqual([
      earliestLabel,
      'Recorded',
      null,
      earliestLabel,
      null,
    ])
    expect(cellLabels('20264567')).toEqual([
      earliestLabel,
      'Recorded',
      null,
      null,
      earliestLabel,
    ])
    expect(cellLabels('20267890')).toEqual([
      'Recorded',
      earliestLabel,
      null,
      'Recorded',
      null,
    ])
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()
    expect(
      screen.getByText(
        'Marked cells show the earliest completion recorded for each Lab among the displayed users.',
      ),
    ).toBeInTheDocument()

    const earliestMarker = within(rowFor('20261234')).getAllByLabelText(earliestLabel)[0]
    earliestMarker.focus()
    expect(await screen.findByText(/^Completion Time:/)).toBeInTheDocument()

    const trigger = screen.getByRole('button', {
      name: 'Earliest highlight Quiet Inset',
    })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveAttribute('aria-controls', 'completion-highlight-options')
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const dialog = screen.getByRole('dialog', { name: 'Earliest highlight' })
    const optionNames = [
      'Hide earliest completion',
      'Quiet Inset',
      'Gold Underline',
      'Folded Corner',
      'Sunburst Seal',
      'Laurel Sprigs',
      'Gilt Bracket Frame',
    ]
    const optionButtons = within(dialog).getAllByRole('button')
    expect(optionButtons).toHaveLength(7)
    optionNames.forEach((name, index) => {
      const button = within(dialog).getByRole('button', { name })
      expect(button).toBe(optionButtons[index])
      expect(button).toHaveAttribute(
        'aria-pressed',
        name === 'Quiet Inset' ? 'true' : 'false',
      )
    })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Hide earliest completion' }))
    expect(screen.queryByRole('dialog', { name: 'Earliest highlight' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', {
      name: 'Earliest highlight Hide earliest completion',
    })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryAllByLabelText(earliestLabel)).toHaveLength(0)
    expect(screen.queryByText(/Marked cells show the earliest/)).not.toBeInTheDocument()
    expect(screen.getAllByLabelText('Recorded', { exact: true })).toHaveLength(9)
    const normalMarker = within(rowFor('20261234')).getAllByLabelText('Recorded', { exact: true })[0]
    normalMarker.focus()
    expect(await screen.findByText(/^Completion Time:/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', {
      name: 'Earliest highlight Hide earliest completion',
    }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Earliest highlight' }))
      .getByRole('button', { name: 'Quiet Inset' }))
    expect(screen.getAllByLabelText(earliestLabel)).toHaveLength(5)
    expect(screen.getByText(/Marked cells show the earliest/)).toBeInTheDocument()
  })

  it('exports exactly the displayed cohort with all Lab columns', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026\\d{4}$')
    stubBoardFetch(filterBoardResponse)
    let downloadedBlob: Blob | undefined
    let downloadedFilename: string | undefined
    vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
      downloadedBlob = value as Blob
      return 'blob:test'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadedFilename = this.download
    })

    renderAt('/completion')

    expect(
      await screen.findByRole('rowheader', { name: '20261234' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }))

    expect(click).toHaveBeenCalledOnce()
    expect(downloadedFilename).toBe('completion-records-spring-2026.csv')
    expect(downloadedBlob).toBeDefined()
    expect(await readBlobText(downloadedBlob!)).toBe(
      '\uFEFFname,affine,caesar,rsa,vigenere,xor\r\n'
      + '20261234,2026-10-02 09:15:30,2026-10-06 11:20:00,,2026-10-04 14:00:00,\r\n'
      + '20264567,2026-10-02 09:15:30,2026-10-05 10:00:00,,,2026-10-05 12:00:00\r\n'
      + '20267890,2026-10-05 08:00:00,2026-10-04 10:00:00,,2026-10-05 14:00:00,\r\n',
    )
  })

  it('opens an invalid initial default for correction and withholds results and totals', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026[')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')

    const filter = await screen.findByRole('region', { name: 'User filter' })
    expect(within(filter).getByRole('button', { name: 'Hide filter' }))
      .toHaveAttribute('aria-expanded', 'true')
    const input = within(filter).getByLabelText('Filter by User ID')
    expect(input).toHaveAttribute('role', 'textbox')
    expect(input).toHaveAttribute('aria-multiline', 'true')
    expect(input.textContent).toBe('^2026[')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to view records.',
    )
    expect(within(filter).getByText('Invalid expression')).toBeInTheDocument()
    expect(within(filter).getByLabelText('Active filter: ^2026[')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Completion Record totals' }))
      .not.toBeInTheDocument()
    expect(screen.queryByLabelText(/earliest completion/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    setFilterValue(input, '^2026\\d{4}$')
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()
    expect(within(filter).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(filter).getByText('Showing 3 of 4 users')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()

    fireEvent.click(within(filter).getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(within(filter).getByLabelText('Active filter: All users')).toBeInTheDocument()
    expect(within(filter).getByText('Showing 4 of 4 users')).toBeInTheDocument()
    const allTotals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(allTotals).getByRole('group', { name: 'Users: 4' })).toBeInTheDocument()
    expect(within(allTotals).getByRole('group', { name: 'Observed Labs: 5' })).toBeInTheDocument()
    expect(
      within(allTotals).getByRole('group', { name: 'Completion Records: 13' }),
    ).toBeInTheDocument()

    fireEvent.click(within(filter).getByRole('button', { name: 'Restore default' }))
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )
    expect(screen.getByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('clears, restores and reapplies a valid runtime default on remount', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026\\d{4}$')
    stubBoardFetch(filterBoardResponse)

    const first = renderAt('/completion')
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    let filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    const input = within(filter).getByLabelText('Filter by User ID')
    expect(input.textContent).toBe('^2026\\d{4}$')
    expect(filter).toHaveTextContent('Default: ^2026\\d{4}$')

    fireEvent.click(within(filter).getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(within(filter).getByText('Showing 4 of 4 users')).toBeInTheDocument()
    expect(within(filter).getByRole('button', { name: 'Restore default' })).toBeEnabled()

    fireEvent.click(within(filter).getByRole('button', { name: 'Restore default' }))
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()
    expect(input.textContent).toBe('^2026\\d{4}$')
    expect(within(filter).getByText('Showing 3 of 4 users')).toBeInTheDocument()
    expect(within(filter).getByRole('button', { name: 'Restore default' })).toBeDisabled()

    setFilterValue(input, '2026')
    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(input.textContent).toBe('2026')
    first.unmount()

    renderAt('/completion')
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()
    filter = screen.getByRole('region', { name: 'User filter' })
    expect(within(filter).getByLabelText('Filter by User ID').textContent)
      .toBe('^2026\\d{4}$')
  })

  it.each([
    { name: 'missing', value: undefined },
    { name: 'empty', value: '' },
  ])('shows all users when the runtime default is $name', async ({ value }) => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault(value)
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')

    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    const filter = screen.getByRole('region', { name: 'User filter' })
    expect(within(filter).getByLabelText('Active filter: All users')).toBeInTheDocument()
    expect(within(filter).getByText('Showing 4 of 4 users')).toBeInTheDocument()
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    expect(within(filter).getByLabelText('Filter by User ID').textContent).toBe('')
    expect(within(filter).getByText('No default filter is set for this deployment.')).toBeInTheDocument()
    expect(within(filter).getByRole('button', { name: 'Restore default' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
  })

  it('matches JavaScript regex substrings and anchored patterns like manual input', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026\\d{4}$')
    stubBoardFetch(filterBoardResponse)

    const configured = renderAt('/completion')
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    const configuredRows = screen.getAllByRole('rowheader').map((header) => header.textContent)
    const configuredFilter = screen.getByRole('region', { name: 'User filter' })
    expect(within(configuredFilter).getByLabelText('Filter by User ID').textContent)
      .toBe('^2026\\d{4}$')
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()
    configured.unmount()

    setRuntimeDefault(undefined)
    renderAt('/completion')
    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    const input = within(filter).getByLabelText('Filter by User ID')

    setFilterValue(input, '^2026\\d{4}$')
    expect(screen.getAllByRole('rowheader').map((header) => header.textContent))
      .toEqual(configuredRows)
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()

    setFilterValue(input, '2026')
    expect(screen.getByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(screen.getAllByRole('rowheader')).toHaveLength(4)

    setFilterValue(input, '^2026')
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('rowheader')).toHaveLength(3)
  })

  it('retains the last valid view on later invalid input and handles valid empty results', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026\\d{4}$')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    const input = within(filter).getByLabelText('Filter by User ID')
    const earliestLabel = 'Recorded: earliest completion in this Lab'

    setFilterValue(input, '^2026[')
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )
    expect(within(filter).getByText('Invalid expression')).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: '99202612' })).not.toBeInTheDocument()
    expect(screen.getAllByLabelText(earliestLabel)).toHaveLength(5)
    const retainedTotals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(retainedTotals).getByRole('group', { name: 'Users: 3' })).toBeInTheDocument()
    expect(
      within(retainedTotals).getByRole('group', { name: 'Observed Labs: 4' }),
    ).toBeInTheDocument()
    expect(
      within(retainedTotals).getByRole('group', { name: 'Completion Records: 9' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    setFilterValue(input, '^missing$')
    expect(await screen.findByText('No users match the current filter.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(earliestLabel)).not.toBeInTheDocument()
    const emptyTotals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(emptyTotals).getByRole('group', { name: 'Users: 0' })).toBeInTheDocument()
    expect(within(emptyTotals).getByRole('group', { name: 'Observed Labs: 0' })).toBeInTheDocument()
    expect(
      within(emptyTotals).getByRole('group', { name: 'Completion Records: 0' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    setFilterValue(input, '^2026[')
    expect(await screen.findByText('The last valid filter matched no users.')).toBeInTheDocument()
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    fireEvent.click(within(filter).getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
  })

  it('keeps an invalid initial default correctable on a backend-empty board', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026[')
    stubBoardFetch(emptyBoardResponse)

    renderAt('/completion')

    const filter = await screen.findByRole('region', { name: 'User filter' })
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to view records.',
    )
    expect(screen.queryByRole('group', { name: 'Completion Record totals' }))
      .not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    fireEvent.click(within(filter).getByRole('button', { name: 'Clear' }))
    expect(await screen.findByText('No Completion Records for empty-run')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    const totals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(totals).getByRole('group', { name: 'Users: 0' })).toBeInTheDocument()
  })

  it('ignores removed highlight links and closes the option list from Escape, outside pointer and keyboard', async () => {
    await i18n.changeLanguage('en-US')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion?highlight=round1-a')
    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: 'Earliest highlight Quiet Inset' })
    expect(trigger).toHaveAttribute(
      'aria-labelledby',
      'completion-highlight-label completion-highlight-trigger-label',
    )
    expect(trigger).toHaveAttribute('aria-controls', 'completion-highlight-options')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: 'Earliest highlight' })).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: 'Earliest highlight' })).not.toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: 'Earliest highlight' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Earliest highlight' })).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()

    const user = userEvent.setup()
    trigger.focus()
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog', { name: 'Earliest highlight' })
    expect(dialog).toBeInTheDocument()
    const gold = within(dialog).getByRole('button', { name: 'Gold Underline' })
    gold.focus()
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('dialog', { name: 'Earliest highlight' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Earliest highlight Gold Underline' }))
      .toHaveFocus()
  })

  it('renders filter and highlight copy in zh-CN', async () => {
    await i18n.changeLanguage('zh-CN')
    setRuntimeDefault('^2026\\d{4}$')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')

    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    const filter = screen.getByRole('region', { name: '用户筛选' })
    expect(within(filter).getByLabelText('按用户 ID 筛选').textContent).toBe('^2026\\d{4}$')
    expect(within(filter).getByLabelText('当前筛选：^2026\\d{4}$')).toBeInTheDocument()
    expect(within(filter).getByRole('button', { name: '展开筛选' })).toBeInTheDocument()
    expect(within(filter).getByText('显示 3 名用户，共 4 名')).toBeInTheDocument()
    expect(
      screen.getByText('带标记的单元格表示当前显示用户中该实验最早的完成记录。'),
    ).toBeInTheDocument()
    expect(screen.getAllByLabelText('已记录：该实验最早完成')).toHaveLength(5)

    fireEvent.click(screen.getByRole('button', { name: '首个完成高亮 静线内框' }))
    const dialog = screen.getByRole('dialog', { name: '首个完成高亮' })
    const names = [
      '不显示首个完成',
      '静线内框',
      '金色短划',
      '折页角',
      '放射金印',
      '月桂双枝',
      '描金角框',
    ]
    const buttons = within(dialog).getAllByRole('button')
    expect(buttons).toHaveLength(7)
    names.forEach((name, index) => {
      expect(within(dialog).getByRole('button', { name })).toBe(buttons[index])
    })
  })

  it('freezes the last valid displayed matrix when cached data refreshes while invalid', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026\\d{4}$')
    const history = createMemoryHistory({ initialEntries: ['/completion'] })
    let resolveRefresh: ((value: Response) => void) | undefined
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(filterBoardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve
          }),
      )
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion', history)
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: '20260000' })).not.toBeInTheDocument()
    const initialTotals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(initialTotals).getByRole('group', { name: 'Users: 3' })).toBeInTheDocument()
    expect(within(initialTotals).getByRole('group', { name: 'Observed Labs: 4' })).toBeInTheDocument()
    expect(
      within(initialTotals).getByRole('group', { name: 'Completion Records: 9' }),
    ).toBeInTheDocument()

    history.push('/')
    await screen.findByRole('button', { name: 'Practice' })
    history.push('/completion')
    expect(
      await screen.findByRole('status', { name: 'Refreshing Completion Records' }),
    ).toBeInTheDocument()

    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    setFilterValue(within(filter).getByLabelText('Filter by User ID'), '^2026[')
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )

    resolveRefresh?.(
      new Response(JSON.stringify(revalidatedBoardResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await waitFor(() => {
      expect(
        screen.queryByRole('status', { name: 'Refreshing Completion Records' }),
      ).not.toBeInTheDocument()
    })

    expect(screen.queryByRole('rowheader', { name: '20260000' })).not.toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    const frozenTotals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(frozenTotals).getByRole('group', { name: 'Users: 3' })).toBeInTheDocument()
    expect(within(frozenTotals).getByRole('group', { name: 'Observed Labs: 4' })).toBeInTheDocument()
    expect(
      within(frozenTotals).getByRole('group', { name: 'Completion Records: 9' }),
    ).toBeInTheDocument()
    const row = screen.getByRole('rowheader', { name: '20261234' }).closest('tr')
    if (!row) throw new Error('missing frozen row')
    expect(
      within(row).getAllByLabelText('Recorded: earliest completion in this Lab'),
    ).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    fireEvent.click(within(filter).getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('rowheader', { name: '20260000' })).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    const allTotals = screen.getByRole('group', { name: 'Completion Record totals' })
    expect(within(allTotals).getByRole('group', { name: 'Users: 5' })).toBeInTheDocument()
    expect(within(allTotals).getByRole('group', { name: 'Observed Labs: 6' })).toBeInTheDocument()
    expect(
      within(allTotals).getByRole('group', { name: 'Completion Records: 15' }),
    ).toBeInTheDocument()
  })

  it('resets filter state when cached revalidation returns a different Course Run', async () => {
    await i18n.changeLanguage('en-US')
    const history = createMemoryHistory({ initialEntries: ['/completion'] })
    let resolveRefresh: ((value: Response) => void) | undefined
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(filterBoardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve
          }),
      )
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion', history)
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    history.push('/')
    await screen.findByRole('button', { name: 'Practice' })
    history.push('/completion')
    expect(
      await screen.findByRole('status', { name: 'Refreshing Completion Records' }),
    ).toBeInTheDocument()

    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    setFilterValue(within(filter).getByLabelText('Filter by User ID'), '^2026[')
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )

    resolveRefresh?.(
      new Response(JSON.stringify({
        data: {
          completionBoard: {
            courseRunId: 'new-run-2027',
            students: [{
              studentId: '20270000',
              completions: [{ labId: 'rsa', completedAt: '2027-10-01T08:00:00Z' }],
            }],
          },
        },
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await waitFor(() => {
      expect(
        screen.queryByRole('status', { name: 'Refreshing Completion Records' }),
      ).not.toBeInTheDocument()
    })

    expect(await screen.findByText(/new-run-2027/)).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: '20270000' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: '20261234' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    const resetFilter = screen.getByRole('region', { name: 'User filter' })
    expect(within(resetFilter).getByRole('button', { name: 'Show filter' }))
      .toHaveAttribute('aria-expanded', 'false')
    expect(within(resetFilter).getByLabelText('Filter by User ID').textContent).toBe('')
    expect(within(resetFilter).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows current-run rows after navigating from a historical run with an invalid draft', async () => {
    await i18n.changeLanguage('en-US')
    const history = createMemoryHistory({ initialEntries: ['/completion/fall-2025'] })
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { variables?: { courseRunId?: string } }
      const response = body.variables?.courseRunId === 'fall-2025'
        ? historicalBoardResponse
        : filterBoardResponse
      return Promise.resolve(new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }))
    })
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion/fall-2025', history)
    expect(await screen.findByRole('rowheader', { name: 'alice' })).toBeInTheDocument()
    const historicalFilter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(historicalFilter).getByRole('button', { name: 'Show filter' }))
    setFilterValue(within(historicalFilter).getByLabelText('Filter by User ID'), '^2026[')
    expect(within(historicalFilter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )
    expect(screen.getByRole('rowheader', { name: 'alice' })).toBeInTheDocument()

    history.push('/completion')

    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: 'alice' })).not.toBeInTheDocument()
    expect(screen.queryByText(/fall-2025/)).not.toBeInTheDocument()
    expect(screen.getByText(/spring-2026/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    const currentFilter = screen.getByRole('region', { name: 'User filter' })
    expect(within(currentFilter).getByRole('button', { name: 'Show filter' }))
      .toHaveAttribute('aria-expanded', 'false')
    expect(within(currentFilter).getByLabelText('Filter by User ID').textContent).toBe('')
    expect(within(currentFilter).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('represents a runtime default with literal newlines in the multiline editor and default note', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('2026\n|9920')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')

    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(screen.queryByRole('rowheader', { name: '20261234' })).not.toBeInTheDocument()
    const expectedIds = ['20261234', '20264567', '20267890', '99202612']
      .filter((studentId) => new RegExp('2026\n|9920').test(studentId))
    expect(screen.getAllByRole('rowheader').map((header) => header.textContent))
      .toEqual(expectedIds)

    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    const input = within(filter).getByLabelText('Filter by User ID')
    expect(input).toHaveAttribute('role', 'textbox')
    expect(input).toHaveAttribute('aria-multiline', 'true')
    expect(input.textContent).toBe('2026\n|9920')
    const defaultNote = within(filter).getByText(/^Default:/)
    expect(defaultNote.textContent).toBe('Default: 2026\n|9920')
    expect(defaultNote.querySelector('code')?.textContent).toBe('2026\n|9920')
  })

  it('preserves a literal backtick in the runtime default editor and default note', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026|`$')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')

    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    const input = within(filter).getByLabelText('Filter by User ID')
    expect(input).toHaveAttribute('role', 'textbox')
    expect(input).toHaveAttribute('aria-multiline', 'true')
    expect(input.textContent).toBe('^2026|`$')
    const defaultNote = within(filter).getByText(/^Default:/)
    expect(defaultNote.textContent).toBe('Default: ^2026|`$')
    expect(defaultNote.querySelector('code')?.textContent).toBe('^2026|`$')
  })

  it('keeps literal carriage returns in the editable filter and rejects the CR pattern', async () => {
    await i18n.changeLanguage('en-US')
    const configured = '2026|[\r-\n]'
    setRuntimeDefault(configured)
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')

    const filter = await screen.findByRole('region', { name: 'User filter' })
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to view records.',
    )
    const input = within(filter).getByLabelText('Filter by User ID')
    expect(input).toHaveAttribute('role', 'textbox')
    expect(input).toHaveAttribute('aria-multiline', 'true')
    expect(input.textContent).toBe(configured)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Completion Record totals' }))
      .not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    const defaultNote = within(filter).getByText(/^Default:/)
    expect(defaultNote.textContent).toBe(`Default: ${configured}`)
    expect(defaultNote.querySelector('code')?.textContent).toBe(configured)

    fireEvent.click(within(filter).getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(input.textContent).toBe('')
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()

    fireEvent.click(within(filter).getByRole('button', { name: 'Restore default' }))
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    expect(input.textContent).toBe(configured)

    fireEvent.click(within(filter).getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
    setFilterValue(input, configured)
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    expect(input.textContent).toBe(configured)
  })

  it('pastes literal carriage returns into the cleared editor without normalizing them', async () => {
    await i18n.changeLanguage('en-US')
    setRuntimeDefault('^2026\\d{4}$')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    const input = within(filter).getByLabelText('Filter by User ID')
    fireEvent.click(within(filter).getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(within(filter).getByText('Showing 4 of 4 users')).toBeInTheDocument()
    expect(input.textContent).toBe('')

    const configured = '2026|[\r-\n]'
    selectFilterRange(input, 0, 0)
    const pasteEvent = pasteFilterValue(input, configured)
    expect(pasteEvent.defaultPrevented).toBe(true)
    expect(input.textContent).toBe(configured)
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )
    expect(within(filter).getByText('Invalid expression')).toBeInTheDocument()
    expect(within(filter).queryByText('Showing 4 of 4 users')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    expect(screen.getByRole('rowheader', { name: '99202612' })).toBeInTheDocument()
    expect(screen.getAllByRole('rowheader')).toHaveLength(4)
  })

  it('pastes literal carriage returns over a selected no-match expression and keeps the empty view', async () => {
    await i18n.changeLanguage('en-US')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    const input = within(filter).getByLabelText('Filter by User ID')
    setFilterValue(input, '^missing$')
    expect(await screen.findByText('No users match the current filter.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
    expect(input.textContent).toBe('^missing$')

    const configured = '2026|[\r-\n]'
    selectFilterContents(input)
    const pasteEvent = pasteFilterValue(input, configured)
    expect(pasteEvent.defaultPrevented).toBe(true)
    expect(input.textContent).toBe(configured)
    expect(within(filter).getByRole('alert')).toHaveTextContent(
      'The regular expression is invalid. Fix or clear it to update the results.',
    )
    expect(screen.getByText('The last valid filter matched no users.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryAllByRole('rowheader')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  })

  it('replaces only the selected range when pasting non-ASCII multiline text', async () => {
    await i18n.changeLanguage('en-US')
    stubBoardFetch(filterBoardResponse)

    renderAt('/completion')
    expect(await screen.findByRole('rowheader', { name: '20261234' })).toBeInTheDocument()
    const filter = screen.getByRole('region', { name: 'User filter' })
    fireEvent.click(within(filter).getByRole('button', { name: 'Show filter' }))
    const input = within(filter).getByLabelText('Filter by User ID')
    setFilterValue(input, 'aa🙂bb')
    expect(input.textContent).toBe('aa🙂bb')

    const payload = '中\r\nx🙂'
    selectFilterRange(input, 2, 4)
    const pasteEvent = pasteFilterValue(input, payload)
    expect(pasteEvent.defaultPrevented).toBe(true)
    expect(input.textContent).toBe('aa中\r\nx🙂bb')
    expect(window.getSelection()?.isCollapsed).toBe(true)
    expect(filterCaretOffset(input)).toBe('aa'.length + payload.length)

    selectFilterRange(input, 0, 2)
    const emptyPaste = pasteFilterValue(input, '')
    expect(emptyPaste.defaultPrevented).toBe(false)
    expect(input.textContent).toBe('aa中\r\nx🙂bb')
    expect(window.getSelection()?.toString()).toBe('aa')
  })

  it('recovers through Retry after an initial failure', async () => {
    await i18n.changeLanguage('en-US')
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(boardResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    renderAt('/completion')

    expect(
      await screen.findByText('Unable to load Completion Records.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()

    screen.getByRole('button', { name: 'Retry' }).click()

    expect(await screen.findByRole('rowheader', { name: 'alice' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled()
    expect(
      screen.queryByText('Unable to load Completion Records.'),
    ).not.toBeInTheDocument()
  })
})
