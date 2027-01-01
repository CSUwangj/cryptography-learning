import { readFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page } from '@playwright/test'

type Endpoint = { host: string, port: number }
type LabId = 'lab-a' | 'lab-b'
type Locale = 'en-US' | 'zh-CN'

const labIds: LabId[] = ['lab-a', 'lab-b']
const headings: Record<LabId, string> = {
  'lab-a': 'Lab A Heading',
  'lab-b': 'Lab B Heading',
}
const labAEndpoints: Endpoint[] = [
  { host: 'a-one.challenge.example.test', port: 19020 },
  { host: 'a-two.challenge.example.test', port: 19021 },
  { host: 'shared.challenge.example.test', port: 19030 },
]
const labBEndpoints: Endpoint[] = [
  { host: 'shared.challenge.example.test', port: 19030 },
  { host: 'b.challenge.example.test', port: 19040 },
]
const labEndpoints: Record<LabId, Endpoint[]> = {
  'lab-a': labAEndpoints,
  'lab-b': labBEndpoints,
}
const categoryNames: Record<Locale, string> = {
  'en-US': 'Classical',
  'zh-CN': '古典密码',
}
const labNames: Record<LabId, Record<Locale, string>> = {
  'lab-a': { 'en-US': 'Lab A', 'zh-CN': '实验甲' },
  'lab-b': { 'en-US': 'Lab B', 'zh-CN': '实验乙' },
}

type Labels = {
  locale: Locale
  practiceDialog: string
  category: string
  labs: Record<LabId, string>
  endpoint: (index: number) => string
  clear: string
  download: string
  downloadScope: string
  disconnected: string
  retry: string
  exit: string
}

const labelsByLocale: Record<Locale, Labels> = {
  'en-US': {
    locale: 'en-US',
    practiceDialog: 'Practice Navigation',
    category: categoryNames['en-US'],
    labs: { 'lab-a': labNames['lab-a']['en-US'], 'lab-b': labNames['lab-b']['en-US'] },
    endpoint: (index) => `Web Endpoint ${index}`,
    clear: 'Clear',
    download: 'Export current session',
    downloadScope: 'This saves a plain-text file with only the text currently retained in this terminal. Earlier text that was evicted or discarded is not included. Save before the terminal is replaced, the page is refreshed, or you leave or switch Labs.',
    disconnected: 'Disconnected from Challenge',
    retry: 'Retry',
    exit: 'Exit',
  },
  'zh-CN': {
    locale: 'zh-CN',
    practiceDialog: '实践导航',
    category: categoryNames['zh-CN'],
    labs: { 'lab-a': labNames['lab-a']['zh-CN'], 'lab-b': labNames['lab-b']['zh-CN'] },
    endpoint: (index) => `网页节点 ${index}`,
    clear: '关闭所有',
    download: '导出当前会话',
    downloadScope: '此操作会保存一个纯文本文件，其中仅包含此终端当前保留的文本。之前已移出或丢弃的文本不会包含在内。请在终端被替换、刷新页面或离开或切换实验之前保存。',
    disconnected: '与挑战的连接已断开',
    retry: '重试',
    exit: '退出',
  },
}

type TrackedConnection = {
  id: number
  endpoint: string
  url: string
  marker: string
  messages: string[]
  closed: boolean
  close: () => Promise<void>
}

type EndpointTracker = {
  connections: TrackedConnection[]
  byEndpoint: (endpoint: Endpoint) => TrackedConnection[]
}

const endpointKey = (endpoint: Endpoint) => `${endpoint.host}:${endpoint.port}`

const mockPracticeGraphQL = async (page: Page) => {
  const catalog = {
    data: {
      practice: {
        __typename: 'Practice',
        labCategories: [{
          __typename: 'LabCategory',
          id: 'classical',
          name: (Object.keys(categoryNames) as Locale[]).map((lang) => ({
            __typename: 'Translation',
            lang,
            text: categoryNames[lang],
          })),
          labs: labIds.map((id) => ({
            __typename: 'Lab',
            id,
            resources: (Object.keys(categoryNames) as Locale[]).map((lang) => ({
              __typename: 'ResourceWithTranslation',
              lang,
              name: labNames[id][lang],
            })),
            wsEndpoints: [],
            tcpEndpoints: [],
          })),
        }],
      },
    },
  }

  await page.route('**/query', (route) => {
    const { operationName, variables } = (route.request().postDataJSON() ?? {}) as {
      operationName?: string
      variables?: { labId?: string, language?: string }
    }
    if (operationName === 'Practices') {
      return route.fulfill({ json: catalog })
    }
    if (operationName === 'Lab') {
      const labId = variables?.labId
      if (labId !== 'lab-a' && labId !== 'lab-b') {
        throw new Error(`Unexpected Lab variables: ${JSON.stringify(variables)}`)
      }
      const language: Locale = variables?.language === 'zh-CN' ? 'zh-CN' : 'en-US'
      return route.fulfill({
        json: {
          data: {
            lab: {
              __typename: 'LabInstance',
              lang: language,
              name: labNames[labId][language],
              content: `# ${headings[labId]}\n\nSynthetic Lab description for ${headings[labId]}.\n`,
              wsEndpoints: labEndpoints[labId].map((endpoint) => ({ __typename: 'Endpoint', ...endpoint })),
              tcpEndpoints: [],
            },
          },
        },
      })
    }
    throw new Error(`Unexpected GraphQL operation: ${operationName}`)
  })
}

const trackEndpoints = async (page: Page): Promise<EndpointTracker> => {
  const connections: TrackedConnection[] = []
  let nextId = 1
  await page.routeWebSocket(/challenge\.example\.test/, (socket) => {
    const parsed = new URL(socket.url())
    const endpoint = `${parsed.hostname}:${parsed.port}`
    const id = nextId
    nextId += 1
    const connection: TrackedConnection = {
      id,
      endpoint,
      url: socket.url(),
      marker: `LAB-SWITCH-CONNECTION-${id}-MARKER`,
      messages: [],
      closed: false,
      close: () => socket.close(),
    }
    connections.push(connection)
    socket.onMessage((message) => connection.messages.push(message.toString()))
    socket.onClose(() => {
      connection.closed = true
    })
    socket.send(`${connection.marker}\r\n`)
  })
  return {
    connections,
    byEndpoint: (endpoint) => connections.filter((connection) => connection.endpoint === endpointKey(endpoint)),
  }
}

const cardFor = (page: Page, endpoint: Endpoint): Locator =>
  page.locator('[data-terminal-card]').filter({
    has: page.getByRole('heading', { name: endpoint.host, exact: true }),
  })

const navigateThroughPracticeNavigation = async (page: Page, labels: Labels, destination: LabId) => {
  await page.locator('[data-practice-navigation] button').click()
  const navigation = page.getByRole('dialog', { name: labels.practiceDialog, exact: true })
  await expect(navigation).toBeVisible()
  await navigation.getByRole('button', { name: labels.category, exact: true }).click()
  await navigation.getByRole('button', { name: labels.labs[destination], exact: true }).click()
  await expect(navigation).toHaveCount(0)
  await expect(page).toHaveURL(`/practice/classical/${destination}`)
  await expect(page.getByRole('heading', { name: headings[destination], exact: true })).toBeVisible()
}

const openEndpoint = async (
  page: Page,
  buttonName: string,
  tracker: EndpointTracker,
  endpoint: Endpoint,
) => {
  const previousIds = new Set(tracker.connections.map(({ id }) => id))
  await page.getByRole('button', { name: buttonName, exact: true }).click()
  await expect.poll(() => tracker.connections.some(({ id }) => !previousIds.has(id))).toBe(true)
  const connection = tracker.connections.find(({ id }) => !previousIds.has(id))
  if (!connection) {
    throw new Error(`accepted connection for ${endpointKey(endpoint)} unavailable`)
  }
  expect(connection.endpoint).toBe(endpointKey(endpoint))
  const card = cardFor(page, endpoint)
  // The marker is sent only after the browser opens the socket and attaches its reader.
  await expect(card.locator('.xterm-rows')).toContainText(connection.marker)
  return { connection, card }
}

const downloadCardText = async (page: Page, card: Locator, label: string) => {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    card.getByRole('button', { name: label, exact: true }).click(),
  ])
  const filePath = await download.path()
  if (!filePath) {
    throw new Error('download path unavailable')
  }
  return readFile(filePath, 'utf8')
}

test.describe('Lab switch terminal disposal (#160)', () => {
  const labels = labelsByLocale['en-US']

  test('disposes multiple A terminals on switch and does not restore them on return', async ({ page }) => {
    await page.addInitScript((language) => localStorage.setItem('i18nextLng', language), labels.locale)
    await mockPracticeGraphQL(page)
    const tracker = await trackEndpoints(page)
    await page.goto('/practice/classical/lab-a')
    await expect(page.getByRole('heading', { name: headings['lab-a'], exact: true })).toBeVisible()

    const first = await openEndpoint(page, labels.endpoint(0), tracker, labAEndpoints[0])
    await first.card.locator('.xterm').click()
    await page.keyboard.insertText('alpha-input')
    await expect.poll(() => first.connection.messages.join('')).toContain('alpha-input')

    const second = await openEndpoint(page, labels.endpoint(1), tracker, labAEndpoints[1])
    await second.card.locator('.xterm').click()
    await page.keyboard.insertText('beta-input')
    await expect.poll(() => second.connection.messages.join('')).toContain('beta-input')

    await expect(page.locator('[data-terminal-card]')).toHaveCount(2)
    expect(tracker.connections).toHaveLength(2)
    expect([first.connection.closed, second.connection.closed]).toEqual([false, false])

    await navigateThroughPracticeNavigation(page, labels, 'lab-b')

    await expect(page.locator('[data-terminal-card]')).toHaveCount(0)
    await expect.poll(() => [first.connection, second.connection].every(({ closed }) => closed)).toBe(true)
    expect(tracker.connections).toHaveLength(2)

    const b = await openEndpoint(page, labels.endpoint(1), tracker, labBEndpoints[1])
    expect(tracker.connections).toHaveLength(3)
    expect(b.connection.endpoint).toBe(endpointKey(labBEndpoints[1]))
    expect(b.connection.id).not.toBe(first.connection.id)
    expect(b.connection.id).not.toBe(second.connection.id)
    await expect(page.locator('[data-terminal-card]')).toHaveCount(1)
    await expect(b.card.locator('.xterm-rows')).not.toContainText(first.connection.marker)
    await expect(b.card.locator('.xterm-rows')).not.toContainText(second.connection.marker)

    await navigateThroughPracticeNavigation(page, labels, 'lab-a')

    await expect(page.locator('[data-terminal-card]')).toHaveCount(0)
    await expect.poll(() => [first.connection, second.connection, b.connection].every(({ closed }) => closed)).toBe(true)
    expect(tracker.connections).toHaveLength(3)

    const reopened = await openEndpoint(page, labels.endpoint(0), tracker, labAEndpoints[0])
    expect(tracker.connections).toHaveLength(4)
    expect(reopened.connection.id).not.toBe(first.connection.id)
    await expect(page.locator('[data-terminal-card]')).toHaveCount(1)
    await expect(reopened.card.locator('.xterm-rows')).toContainText(reopened.connection.marker)
    await expect(reopened.card.locator('.xterm-rows')).not.toContainText(first.connection.marker)
    await expect(reopened.card.locator('.xterm-rows')).not.toContainText(second.connection.marker)
    await expect(reopened.card.locator('.xterm-rows')).not.toContainText(b.connection.marker)

    const download = await downloadCardText(page, reopened.card, labels.download)
    expect(download).toContain(reopened.connection.marker)
    expect(download).not.toContain(first.connection.marker)
    expect(download).not.toContain(second.connection.marker)
    expect(download).not.toContain(b.connection.marker)
  })

  test('disposes both Lab sockets when a published page opens in the same tab', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('i18nextLng', 'en-US')
      document.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.testDocument = 'initial' })
    })
    await mockPracticeGraphQL(page)
    await page.route('**/resources/published-pages/catalog.json', route => route.fulfill({ json: [
      { id: 'notes', category: 'classical', titles: { 'en-US': 'Sample notes', 'zh-CN': '示例笔记' }, module: 'v1/notes.js' },
    ] }))
    await page.route(url => url.pathname === '/resources/published-pages/v1/notes.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: `export function render({ root }) {
        root.textContent = 'Synthetic notes';
        return { update() {}, destroy() { root.replaceChildren() } };
      }`,
    }))
    const tracker = await trackEndpoints(page)
    await page.goto('/practice/classical/lab-a')
    await expect(page.getByRole('heading', { name: headings['lab-a'], exact: true })).toBeVisible()
    const opened = [
      await openEndpoint(page, labels.endpoint(0), tracker, labAEndpoints[0]),
      await openEndpoint(page, labels.endpoint(1), tracker, labAEndpoints[1]),
    ]
    await expect(page.locator('[data-terminal-card]')).toHaveCount(2)
    expect(opened.map(({ connection }) => connection.closed)).toEqual([false, false])
    await page.evaluate(() => { document.documentElement.dataset.testDocument = 'kept' })
    const documentRequests: string[] = []
    page.on('request', request => {
      if (request.isNavigationRequest()) documentRequests.push(request.url())
    })

    await page.locator('[data-practice-navigation] button').click()
    const navigation = page.getByRole('dialog', { name: labels.practiceDialog, exact: true })
    await navigation.getByRole('button', { name: 'Sample notes', exact: true }).click()
    await expect(page).toHaveURL('/practice/classical/pages/notes')
    await expect(page.getByText('Synthetic notes', { exact: true })).toBeVisible()
    await expect(page.locator('[data-terminal-card]')).toHaveCount(0)
    await expect.poll(() => opened.every(({ connection }) => connection.closed)).toBe(true)

    await navigateThroughPracticeNavigation(page, labels, 'lab-a')
    await expect(page.locator('html')).toHaveAttribute('data-test-document', 'kept')
    expect(documentRequests).toEqual([])
    await expect(page.locator('[data-terminal-card]')).toHaveCount(0)
    expect(tracker.connections).toHaveLength(2)
    const reopened = await openEndpoint(page, labels.endpoint(0), tracker, labAEndpoints[0])
    expect(tracker.connections).toHaveLength(3)
    const download = await downloadCardText(page, reopened.card, labels.download)
    expect(download).toContain(reopened.connection.marker)
    for (const { connection } of opened) {
      await expect(reopened.card.locator('.xterm-rows')).not.toContainText(connection.marker)
      expect(download).not.toContain(connection.marker)
    }
  })

  test('creates a new B-owned terminal when distinct Labs share a host and port', async ({ page }) => {
    await page.addInitScript((language) => localStorage.setItem('i18nextLng', language), labels.locale)
    await mockPracticeGraphQL(page)
    const tracker = await trackEndpoints(page)
    await page.goto('/practice/classical/lab-a')
    await expect(page.getByRole('heading', { name: headings['lab-a'], exact: true })).toBeVisible()

    const sharedA = labAEndpoints[2]
    const sharedB = labBEndpoints[0]
    expect(endpointKey(sharedA)).toBe(endpointKey(sharedB))
    const a = await openEndpoint(page, labels.endpoint(2), tracker, sharedA)
    expect(tracker.connections).toHaveLength(1)

    await navigateThroughPracticeNavigation(page, labels, 'lab-b')

    await expect(page.locator('[data-terminal-card]')).toHaveCount(0)
    await expect.poll(() => a.connection.closed).toBe(true)
    expect(tracker.connections).toHaveLength(1)

    const b = await openEndpoint(page, labels.endpoint(0), tracker, sharedB)
    expect(tracker.connections).toHaveLength(2)
    expect(b.connection.endpoint).toBe(a.connection.endpoint)
    expect(b.connection.url).toBe(a.connection.url)
    expect(b.connection.id).not.toBe(a.connection.id)
    expect(a.connection.closed).toBe(true)
    expect(tracker.byEndpoint(sharedB).map(({ id, closed }) => ({ id, closed }))).toEqual([
      { id: a.connection.id, closed: true },
      { id: b.connection.id, closed: false },
    ])
    await expect(page.locator('[data-terminal-card]')).toHaveCount(1)
    await expect(b.card.locator('.xterm-rows')).toContainText(b.connection.marker)
    await expect(b.card.locator('.xterm-rows')).not.toContainText(a.connection.marker)

    const download = await downloadCardText(page, b.card, labels.download)
    expect(download).toContain(b.connection.marker)
    expect(download).not.toContain(a.connection.marker)
  })

  for (const locale of ['en-US', 'zh-CN'] as Locale[]) {
    const localized = labelsByLocale[locale]

    test(`preserves current-terminal Retry and Exit after switching Labs with ${locale} controls`, async ({ page }) => {
      await page.addInitScript((language) => localStorage.setItem('i18nextLng', language), localized.locale)
      await mockPracticeGraphQL(page)
      const tracker = await trackEndpoints(page)
      await page.goto('/practice/classical/lab-a')
      await expect(page.getByRole('heading', { name: headings['lab-a'], exact: true })).toBeVisible()

      const a = await openEndpoint(page, localized.endpoint(0), tracker, labAEndpoints[0])
      await navigateThroughPracticeNavigation(page, localized, 'lab-b')
      await expect(page.locator('[data-terminal-card]')).toHaveCount(0)
      await expect.poll(() => a.connection.closed).toBe(true)
      expect(tracker.connections).toHaveLength(1)
      await expect(page.getByRole('button', { name: localized.clear, exact: true })).toBeVisible()

      const b = await openEndpoint(page, localized.endpoint(0), tracker, labBEndpoints[0])
      await expect(b.card.getByRole('button', { name: localized.download, exact: true })).toBeVisible()
      await expect(b.card.getByText(localized.downloadScope, { exact: true })).toBeVisible()

      await b.connection.close()
      await expect(b.card.getByRole('status')).toContainText(localized.disconnected)
      await expect(b.card.getByRole('button', { name: localized.retry, exact: true })).toBeVisible()
      await expect(b.card.getByRole('button', { name: localized.exit, exact: true })).toBeVisible()

      const previousIds = new Set(tracker.connections.map(({ id }) => id))
      await b.card.getByRole('button', { name: localized.retry, exact: true }).click()
      await expect.poll(() => tracker.connections.some(({ id }) => !previousIds.has(id))).toBe(true)
      const retried = tracker.connections.find(({ id }) => !previousIds.has(id))
      if (!retried) {
        throw new Error('retried connection unavailable')
      }
      expect(retried.endpoint).toBe(endpointKey(labBEndpoints[0]))
      expect(retried.id).not.toBe(b.connection.id)
      expect(tracker.connections).toHaveLength(3)

      const retriedCard = cardFor(page, labBEndpoints[0])
      await expect(retriedCard.locator('.xterm-rows')).toContainText(retried.marker)
      await expect(retriedCard.locator('.xterm-rows')).not.toContainText(b.connection.marker)
      await expect(retriedCard.locator('.xterm-rows')).not.toContainText(a.connection.marker)
      const download = await downloadCardText(page, retriedCard, localized.download)
      expect(download).toContain(retried.marker)
      expect(download).not.toContain(b.connection.marker)
      expect(download).not.toContain(a.connection.marker)

      await retried.close()
      await expect(retriedCard.getByRole('status')).toContainText(localized.disconnected)
      await retriedCard.getByRole('button', { name: localized.exit, exact: true }).click()
      await expect(page.locator('[data-terminal-card]')).toHaveCount(0)
      expect(tracker.connections).toHaveLength(3)
      await expect(page.getByRole('heading', { name: headings['lab-b'], exact: true })).toBeVisible()
    })
  }
})
