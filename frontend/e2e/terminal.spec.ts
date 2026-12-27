import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixtureScript = path.join(here, 'fixtures', 'browser_terminal_fixture.py')
const retainedSample = 'RETAINED-LINE-ONE\n保留行二 — café π'
const downloadLabel = 'Export current session'
const downloadScope = 'This saves a plain-text file with only the text currently retained in this terminal. Earlier text that was evicted or discarded is not included. Save before the terminal is replaced, the page is refreshed, or you leave or switch Labs.'
const chineseDownloadLabel = '导出当前会话'
const chineseDownloadScope = '此操作会保存一个纯文本文件，其中仅包含此终端当前保留的文本。之前已移出或丢弃的文本不会包含在内。请在终端被替换、刷新页面或离开或切换实验之前保存。'
const fixtureEventPrefix = 'FIXTURE_EVENT '

type FixtureEvent = { type: string, [key: string]: unknown }

async function startFixture(args: string[] = []): Promise<{
  url: string
  events: FixtureEvent[]
  waitForEvent: (predicate: (event: FixtureEvent) => boolean) => Promise<FixtureEvent>
  stop: () => Promise<void>
}> {
  const child: ChildProcessWithoutNullStreams = spawn(
    'python3',
    [fixtureScript, ...args],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const events: FixtureEvent[] = []
  const eventWaiters = new Set<(event: FixtureEvent) => void>()
  let stdoutBuffer = ''
  const waitForEvent = (predicate: (event: FixtureEvent) => boolean): Promise<FixtureEvent> => {
    const existing = events.find(predicate)
    if (existing) {
      return Promise.resolve(existing)
    }
    const { promise, resolve, reject } = Promise.withResolvers<FixtureEvent>()
    const waiter = (event: FixtureEvent) => {
      if (!predicate(event)) {
        return
      }
      clearTimeout(timer)
      eventWaiters.delete(waiter)
      resolve(event)
    }
    const timer = setTimeout(() => {
      eventWaiters.delete(waiter)
      reject(new Error('fixture event timeout'))
    }, 10_000)
    eventWaiters.add(waiter)
    return promise
  }
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('fixture start timeout')), 10_000)
    child.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk)
    })
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8')
      const lines = stdoutBuffer.split('\n')
      stdoutBuffer = lines.pop() ?? ''
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, '')
        const match = line.match(/listening on (ws:\/\/\S+)/)
        if (match) {
          clearTimeout(timer)
          resolve(match[1])
          continue
        }
        if (line.startsWith(fixtureEventPrefix)) {
          const event = JSON.parse(line.slice(fixtureEventPrefix.length)) as FixtureEvent
          events.push(event)
          for (const waiter of [...eventWaiters]) {
            waiter(event)
          }
        }
      }
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`fixture exited early: ${code}`))
    })
  })

  return {
    url,
    events,
    waitForEvent,
    stop: async () => {
      child.kill('SIGTERM')
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve())
        setTimeout(resolve, 1000)
      })
    },
  }
}

async function openHarness(page: Page, wsUrl: string, options: { localEcho?: boolean, lang?: string } = {}) {
  const params = new URLSearchParams({ url: wsUrl })
  if (options.localEcho) {
    params.set('localEcho', '1')
  }
  if (options.lang) {
    params.set('lang', options.lang)
  }
  await page.goto(`/terminal-harness.html?${params}`)
  await page.waitForFunction(() => {
    const probe = window.__terminalHarness
    return Boolean(probe && probe.inbound.some((frame) => frame.includes('BROWSER-CHALLENGE ready')))
  })
}

async function waitForRetainedSample(page: Page) {
  await page.waitForFunction(
    (sample) => window.__terminalHarness?.getVisibleText().includes(sample),
    '保留行二 — café π',
  )
}

async function downloadRetainedText(page: Page, label = downloadLabel) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: label }).click(),
  ])
  const filePath = await download.path()
  if (!filePath) {
    throw new Error('download path unavailable')
  }
  return {
    filename: download.suggestedFilename(),
    text: await readFile(filePath, 'utf8'),
  }
}

function contrastRatio(foreground: string, background: string): number {
  const luminance = (color: string): number => {
    const channels = (color.match(/\d+/g) ?? []).slice(0, 3).map(Number)
    const [red, green, blue] = channels.map((value) => {
      const channel = value / 255
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const lighter = Math.max(luminance(foreground), luminance(background))
  const darker = Math.min(luminance(foreground), luminance(background))
  return (lighter + 0.05) / (darker + 0.05)
}

async function mockPracticeTerminalGraphQL(page: Page, wsUrl: string) {
  const endpoint = new URL(wsUrl)
  const host = endpoint.hostname
  const port = Number(endpoint.port)
  await page.route('**/query', (route) => {
    const body = route.request().postData() ?? ''
    if (body.includes('completionBoard')) {
      return route.fulfill({ json: { data: { completionBoard: { courseRunId: 'spring-2026', students: [] } } } })
    }
    if (body.includes('lab(')) {
      return route.fulfill({ json: { data: { lab: {
        __typename: 'LabInstance',
        lang: 'en-US',
        name: 'Affine Cipher',
        content: 'Terminal download Lab description.',
        wsEndpoints: [{ __typename: 'Endpoint', host, port }],
        tcpEndpoints: [],
      } } } })
    }
    return route.fulfill({ json: { data: { practice: {
      __typename: 'Practice',
      labCategories: [{
        __typename: 'LabCategory',
        id: 'classical',
        name: [
          { __typename: 'Translation', lang: 'en-US', text: 'Classical Cryptography' },
          { __typename: 'Translation', lang: 'zh-CN', text: '古典密码学' },
        ],
        labs: [{
          __typename: 'Lab',
          id: 'affine',
          resources: [
            { __typename: 'ResourceWithTranslation', lang: 'en-US', name: 'Affine Cipher' },
            { __typename: 'ResourceWithTranslation', lang: 'zh-CN', name: '仿射密码' },
          ],
          wsEndpoints: [{ __typename: 'Endpoint', host, port }],
          tcpEndpoints: [],
        }],
      }],
    } } } })
  })
}

async function getHarness(page: Page) {
  return page.evaluate(() => {
    const probe = window.__terminalHarness
    if (!probe) {
      throw new Error('harness probe missing')
    }
    return {
      visible: probe.getVisibleText(),
      outbound: [...probe.outbound],
      inbound: [...probe.inbound],
      resizeEvents: [...probe.resizeEvents],
      socketCounts: { ...probe.socketCounts },
    }
  })
}

async function copyWithNativeClipboard(page: Page, text: string) {
  await page.evaluate((value) => {
    const seed = document.createElement('textarea')
    seed.dataset.clipboardSeed = 'true'
    seed.value = value
    document.body.appendChild(seed)
    seed.focus()
    seed.select()
  }, text)
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+c`)
  await page.locator('[data-clipboard-seed="true"]').evaluate((seed) => seed.remove())
}

function protocolHex(payload: string): string {
  return Buffer.from(payload, 'utf8')
    .toString('hex')
    .match(/../g)
    ?.join(' ') ?? ''
}

function nativeEvidenceRecord(
  browserVersion: string,
  actual: string,
  clipboardReads: number,
): string {
  const expected = 'cmd-v-native'
  const expectedHex = '63 6d 64 2d 76 2d 6e 61 74 69 76 65'
  const count = actual.split(expected).length - 1
  const passed = actual === expected && count === 1 && clipboardReads === 0
  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : 'N/A (local execution)'

  return `### macos-chrome-cmd-v — ${passed ? 'PASS' : 'FAIL'}
- Date: ${new Date().toISOString()}
- Tested commit: ${process.env.GITHUB_SHA ?? 'local working tree'}
- OS and exact version/build: ${process.env.NATIVE_COMPAT_OS_VERSION ?? process.platform}
- Browser and exact version: Google Chrome ${browserVersion}
- Keyboard layout/input source: U.S.
- Command/key chord: ${process.env.NATIVE_COMPAT_COMMAND ?? 'Cmd+V once'}
- Clipboard text: ${expected}
- Expected protocol output: hex=${expectedHex}; decoded=${expected}; count=1
- Actual protocol output: hex=${protocolHex(actual)}; decoded=${JSON.stringify(actual)}; count=${count}
- Async Clipboard reads: ${clipboardReads}
- Evidence: ${runUrl}
`
}

test.describe('Terminal browser acceptance (#17)', () => {
  test('input reaches the Challenge once and server output renders once', async ({ page }) => {
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await page.locator('.xterm').click()
      await page.keyboard.type('ping-once')

      await page.waitForFunction(() =>
        window.__terminalHarness?.outbound.join('').includes('ping-once'),
      )
      await page.waitForFunction(() =>
        window.__terminalHarness?.inbound.join('').includes('ping-once'),
      )

      const state = await getHarness(page)
      expect(state.outbound.join('')).toContain('ping-once')
      expect(state.outbound.join('').split('ping-once').length - 1).toBe(1)
      expect(state.inbound.join('').split('ping-once').length - 1).toBe(1)
      expect(state.visible).toContain('BROWSER-CHALLENGE ready')
      expect(state.visible).toContain('ping-once')
      expect(state.visible.split('ping-once').length - 1).toBe(1)
    } finally {
      await fixture.stop()
    }
  })

  test('Linux synthetic regression: Ctrl+V renders Challenge-echoed paste once without Async Clipboard reads', async ({
    page,
  }) => {
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)

      await page.evaluate(async () => {
        const clipboard = navigator.clipboard
        const original = clipboard.readText.bind(clipboard)
        let calls = 0
        clipboard.readText = async () => {
          calls += 1
          return original()
        }
        ;(window as unknown as { __clipboardReadCalls?: number }).__clipboardReadCalls = 0
        Object.defineProperty(window, '__clipboardReadCalls', {
          get: () => calls,
          configurable: true,
        })
      })

      await copyWithNativeClipboard(page, 'control-paste')

      await page.locator('.xterm').click()
      await page.keyboard.press('Control+v')

      await page.waitForFunction(() => window.__terminalHarness?.outbound.join('').includes('control-paste'))
      await page.waitForFunction(() =>
        window.__terminalHarness?.getVisibleText().includes('control-paste'),
      undefined,
      { timeout: 5_000 },
      )
      const state = await getHarness(page)
      expect(state.outbound.join('').split('control-paste').length - 1).toBe(1)
      expect(state.inbound.join('').split('control-paste').length - 1).toBe(1)
      expect(state.visible.split('control-paste').length - 1).toBe(1)
      const clipboardReads = await page.evaluate(() => {
        return (window as unknown as { __clipboardReadCalls: number }).__clipboardReadCalls
      })
      expect(clipboardReads).toBe(0)
    } finally {
      await fixture.stop()
    }
  })

  test('raw TCP Challenge mode locally renders pasted input once without server echo', async ({ page }) => {
    const fixture = await startFixture(['--no-echo'])
    try {
      await openHarness(page, fixture.url, { localEcho: true })
      await copyWithNativeClipboard(page, 'visible-paste')

      await page.locator('.xterm').click()
      await page.keyboard.press('Control+v')

      await page.waitForFunction(() =>
        window.__terminalHarness?.outbound.join('').includes('visible-paste'),
      )
      await page.waitForFunction(() =>
        window.__terminalHarness?.getVisibleText().includes('visible-paste'),
      )
      const state = await getHarness(page)
      expect(state.outbound.join('').split('visible-paste').length - 1).toBe(1)
      expect(state.inbound.join('')).not.toContain('visible-paste')
      expect(state.visible.split('visible-paste').length - 1).toBe(1)
    } finally {
      await fixture.stop()
    }
  })

  test('macos-chrome-cmd-v sends the exact native Cmd+V payload without Async Clipboard reads', async ({
    page,
  }, testInfo) => {
    test.skip(process.platform !== 'darwin', 'Cmd+V is a macOS shortcut')
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)

      await page.evaluate(async () => {
        const clipboard = navigator.clipboard
        const original = clipboard.readText.bind(clipboard)
        let calls = 0
        clipboard.readText = async () => {
          calls += 1
          return original()
        }
        ;(window as unknown as { __clipboardReadCalls?: number }).__clipboardReadCalls = 0
        Object.defineProperty(window, '__clipboardReadCalls', {
          get: () => calls,
          configurable: true,
        })
      })

      await copyWithNativeClipboard(page, 'cmd-v-native')
      await page.locator('.xterm').click()
      await page.keyboard.press('Meta+v')
      await page
        .waitForFunction(() => window.__terminalHarness?.outbound.join('').includes('cmd-v-native'), undefined, {
          timeout: 5_000,
        })
        .catch(() => undefined)
      const state = await getHarness(page)
      const clipboardReads = await page.evaluate(() => {
        return (window as unknown as { __clipboardReadCalls: number }).__clipboardReadCalls
      })
      const browserVersion = page.context().browser()?.version() ?? 'unavailable'
      const record = nativeEvidenceRecord(browserVersion, state.outbound.join(''), clipboardReads)
      await writeFile(testInfo.outputPath('macos-chrome-cmd-v.md'), record)
      await testInfo.attach('macos-chrome-cmd-v evidence', {
        body: Buffer.from(record),
        contentType: 'text/markdown',
      })

      if (state.outbound.join('') !== 'cmd-v-native' || clipboardReads !== 0) {
        throw new Error(`Native compatibility evidence follows:\n${record}`)
      }
    } finally {
      await fixture.stop()
    }
  })

  test('multiline paste follows bracketed-paste semantics from the Challenge', async ({ page }) => {
    const fixture = await startFixture(['--bracketed-paste'])
    try {
      await openHarness(page, fixture.url)
      await page.waitForFunction(() =>
        window.__terminalHarness?.inbound.some((frame) => frame.includes('\x1b[?2004h')),
      )

      await copyWithNativeClipboard(page, 'line-one\nline-two')
      await page.locator('.xterm').click()
      await page.keyboard.press('Control+v')

      await page.waitForFunction(() =>
        window.__terminalHarness?.outbound.some((frame) => frame.includes('line-one')),
      )
      const state = await getHarness(page)
      const pasted = state.outbound.find((frame) => frame.includes('line-one'))
      expect(pasted).toBeDefined()
      expect(pasted).toContain('\x1b[200~')
      // xterm normalizes pasted newlines to CR before onData.
      expect(pasted).toMatch(/line-one[\r\n]line-two/)
      expect(pasted).toContain('\x1b[201~')
    } finally {
      await fixture.stop()
    }
  })

  test('password/no-echo input is not locally rendered', async ({ page }) => {
    const fixture = await startFixture(['--no-echo'])
    try {
      await openHarness(page, fixture.url)
      await page.locator('.xterm').click()
      await page.keyboard.type('s3cret-password')

      await page.waitForFunction(() =>
        window.__terminalHarness?.outbound.join('').includes('s3cret-password'),
      )
      const state = await getHarness(page)
      expect(state.outbound.join('')).toContain('s3cret-password')
      expect(state.inbound.join('')).not.toContain('s3cret-password')
      expect(state.visible).not.toContain('s3cret-password')
      expect(state.visible).toContain('BROWSER-CHALLENGE ready')
    } finally {
      await fixture.stop()
    }
  })

  test('Linux synthetic regression: Ctrl+C and Control+Alt+Q reach the Challenge exactly once', async ({ page }) => {
    test.skip(process.platform !== 'linux', 'This is Linux synthetic regression coverage, not native-platform evidence')
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await page.locator('.xterm').click()
      await page.keyboard.press('Control+c')
      await page.keyboard.down('Control')
      await page.keyboard.down('Alt')
      await page.keyboard.press('KeyQ')
      await page.keyboard.up('Alt')
      await page.keyboard.up('Control')

      await page.waitForFunction(() =>
        window.__terminalHarness?.outbound.some((frame) => frame.includes('\u0003')),
      )
      const state = await getHarness(page)
      expect(state.outbound.join('').split('\u0003').length - 1).toBe(1)
      // This synthetic U.S. Linux chord is regression coverage only. It is not
      // evidence for the Windows German-layout native AltGr+Q matrix row.
      expect(state.outbound.join('').split('\x1b\x11').length - 1).toBe(1)
    } finally {
      await fixture.stop()
    }
  })

  test('resizes and reconnects after a dropped Challenge connection', async ({ page }) => {
    const fixture = await startFixture(['--disconnect-on-input'])
    try {
      await openHarness(page, fixture.url)
      const dimensionsBeforeResize = await getHarness(page)
      await page.locator('#terminal').evaluate((element) => {
        ;(element.parentElement as HTMLElement).style.width = '500px'
      })
      await page.waitForFunction(() => (window.__terminalHarness?.resizeEvents.length ?? 0) > 1)

      await page.locator('.xterm').click()
      // The fixture closes after its first data frame. insertText keeps this
      // trigger atomic across browser engines, unlike per-key typing.
      await page.keyboard.insertText('drop-now')
      await expect(page.getByRole('status')).toContainText('Disconnected from Challenge')
      await page.getByRole('button', { name: 'Retry' }).click()
      await page.waitForFunction(() =>
        window.__terminalHarness?.inbound.filter((frame) => frame.includes('BROWSER-CHALLENGE ready')).length === 2,
      )
      const state = await getHarness(page)
      expect(state.outbound.join('').split('drop-now').length - 1).toBe(1)
      expect(state.resizeEvents.at(-1)?.cols).toBeGreaterThan(0)
      expect(state.resizeEvents.at(-1)?.rows).toBeGreaterThan(0)
      expect(state.resizeEvents.at(-1)).not.toEqual(dimensionsBeforeResize.resizeEvents.at(-1))
    } finally {
      await fixture.stop()
    }
  })

  test('fits terminal within phone and desktop container widths', async ({ page }) => {
    const fixture = await startFixture()
    try {
      for (const viewport of [
        { width: 320, height: 844 },
        { width: 390, height: 844 },
        { width: 1280, height: 900 },
      ]) {
        await page.setViewportSize(viewport)
        await openHarness(page, fixture.url)
        const geometry = await page.locator('.xterm').evaluate((element, width) => {
          const rect = element.getBoundingClientRect()
          return {
            left: rect.left,
            right: rect.right,
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: width,
          }
        }, viewport.width)
        expect(geometry.left).toBeGreaterThanOrEqual(0)
        expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth)
        expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth)
      }
    } finally {
      await fixture.stop()
    }
  })

  test('replaces a terminal endpoint and cleans up the old connection', async ({ page }) => {
    const first = await startFixture()
    const second = await startFixture()
    try {
      await openHarness(page, first.url)
      await page.evaluate((url) => window.__terminalHarness?.switchEndpoint(url), second.url)
      await page.waitForFunction(() => (window.__terminalHarness?.socketCounts.closed ?? 0) >= 1)
      await page.locator('.xterm').click()
      await page.keyboard.type('new-endpoint')
      await page.waitForFunction(() =>
        window.__terminalHarness?.inbound.join('').includes('new-endpoint'),
      )
      const state = await getHarness(page)
      expect(state.socketCounts.opened).toBe(2)
      expect(state.outbound.join('').split('new-endpoint').length - 1).toBe(1)
    } finally {
      await first.stop()
      await second.stop()
    }
  })

  test('Strict Mode mounts and unmounts a terminal session safely', async ({ page }) => {
    const fixture = await startFixture()
    try {
      await page.goto(`/terminal-harness.html?strict=1&url=${encodeURIComponent(fixture.url)}`)
      // Production React does not replay Strict Mode effects; the component's
      // unit test covers that development-only cycle. This candidate-image test
      // proves the Strict Mode tree mounts and its real unmount closes the socket.
      await page.waitForFunction(() =>
        window.__terminalHarness?.inbound.some((frame) => frame.includes('BROWSER-CHALLENGE ready')),
      )
      await page.locator('.xterm').click()
      await page.keyboard.type('strict-once')
      await page.waitForFunction(() =>
        window.__terminalHarness?.inbound.join('').includes('strict-once'),
      )
      const state = await getHarness(page)
      expect(state.outbound.join('').split('strict-once').length - 1).toBe(1)
      await page.evaluate(() => window.__terminalHarnessRoot?.unmount())
      await page.waitForFunction(() => (window.__terminalHarness?.socketCounts.closed ?? 0) >= 1)
    } finally {
      await fixture.stop()
    }
  })

  test('downloads connected retained multiline and non-ASCII text without export traffic', async ({ page }) => {
    const fixture = await startFixture(['--retained-sample'])
    try {
      const requests: string[] = []
      page.on('request', (request) => {
        if (/^https?:/i.test(request.url())) {
          requests.push(request.url())
        }
      })
      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      await page.evaluate(() => {
        const probe = window as typeof window & { __exportFetch?: number, __exportXhr?: number }
        probe.__exportFetch = 0
        probe.__exportXhr = 0
        const originalFetch = window.fetch.bind(window)
        window.fetch = ((...args: Parameters<typeof fetch>) => {
          probe.__exportFetch = (probe.__exportFetch ?? 0) + 1
          return originalFetch(...args)
        }) as typeof fetch
        const originalOpen = XMLHttpRequest.prototype.open
        XMLHttpRequest.prototype.open = function (...args) {
          probe.__exportXhr = (probe.__exportXhr ?? 0) + 1
          return originalOpen.apply(this, args)
        }
      })
      const before = await getHarness(page)
      const requestMark = requests.length
      const download = await downloadRetainedText(page)
      await page.waitForTimeout(100)
      const after = await getHarness(page)
      const counts = await page.evaluate(() => {
        const probe = window as typeof window & { __exportFetch?: number, __exportXhr?: number }
        return { fetch: probe.__exportFetch, xhr: probe.__exportXhr }
      })

      expect(download.filename).toBe('terminal.txt')
      expect(download.text).toBe(before.visible)
      expect(download.text).toContain('BROWSER-CHALLENGE ready')
      expect(download.text).toContain(retainedSample)
      expect(after.outbound).toEqual(before.outbound)
      expect(after.inbound).toEqual(before.inbound)
      expect(after.socketCounts).toEqual(before.socketCounts)
      expect(requests.slice(requestMark)).toEqual([])
      expect(counts).toEqual({ fetch: 0, xhr: 0 })
    } finally {
      await fixture.stop()
    }
  })

  test('downloads after disconnect and exits immediately without retrying', async ({ page }) => {
    const fixture = await startFixture(['--retained-sample', '--disconnect-on-input'])
    try {
      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      await page.locator('.xterm').click()
      await page.keyboard.insertText('disconnect-marker')
      await expect(page.getByRole('status')).toContainText('Disconnected from Challenge')
      await page.waitForFunction(() =>
        window.__terminalHarness?.getVisibleText().includes('disconnect-marker'),
      )
      const before = await getHarness(page)
      expect(before.socketCounts.opened).toBe(1)
      const download = await downloadRetainedText(page)
      expect(download.text).toBe(before.visible)
      expect(download.text).toContain('disconnect-marker')
      expect(download.text).toContain(retainedSample)
      await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Exit' })).toBeVisible()

      await page.getByRole('button', { name: 'Exit' }).click()
      await expect(page.getByRole('button', { name: downloadLabel })).toHaveCount(0)
      await expect(page.locator('#terminal')).toHaveCount(0)
      expect(await page.evaluate(() => window.__terminalHarness?.socketCounts.opened)).toBe(1)
      expect(await page.evaluate(() => window.__terminalHarness?.getVisibleText())).not.toContain('disconnect-marker')
    } finally {
      await fixture.stop()
    }
  })

  test('representative PTY consumes corrected line abc through Python input()', async ({ page }) => {
    const fixture = await startFixture(['--pty-input'])
    try {
      await openHarness(page, fixture.url)
      await page.waitForFunction(() => window.__terminalHarness?.inbound.join('').includes('answer: '))
      const settings = await fixture.waitForEvent((event) => event.type === 'pty-settings')
      // Representative Linux PTY defaults: DEL erases, canonical input with
      // ECHO/ECHOE, ICRNL maps CR to NL on input, ONLCR maps NL to CRLF output.
      // Limits: this synthetic Python input() consumer and local PTY defaults
      // do not prove Content runtime settings, BS/DEL equivalence or other OSes.
      expect(settings.erase).toBe(0x7f)
      expect(settings.icanon).toBe(true)
      expect(settings.echo).toBe(true)
      expect(settings.echoe).toBe(true)
      expect(settings.icrnl).toBe(true)
      expect(settings.inlcr).toBe(false)
      expect(settings.igncr).toBe(false)
      expect(settings.onlcr).toBe(true)

      await page.locator('.xterm').click()
      await page.keyboard.type('abx')
      await page.keyboard.press('Backspace')
      await page.keyboard.type('c')
      await page.keyboard.press('Enter')

      const consumed = await fixture.waitForEvent((event) => event.type === 'line-consumed')
      await page.waitForFunction(() => window.__terminalHarness?.getVisibleText().includes('answer: abc'))
      const state = await getHarness(page)
      const outbound = state.outbound.join('')
      expect(outbound).toBe('abx\x7fc\r')
      expect(protocolHex(outbound)).toBe('61 62 78 7f 63 0d')
      expect(consumed.value).toBe('abc')
      expect(state.visible).toContain('answer: abc')
      expect(state.visible).not.toContain('answer: abx')
    } finally {
      await fixture.stop()
    }
  })

  test('retries after disconnect without exiting and downloads only the fresh buffer', async ({ page }) => {
    const fixture = await startFixture(['--retained-sample', '--disconnect-on-input'])
    try {
      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      await page.locator('.xterm').click()
      await page.keyboard.insertText('old-retry-marker')
      await expect(page.getByRole('status')).toContainText('Disconnected from Challenge')
      await page.waitForFunction(() =>
        window.__terminalHarness?.getVisibleText().includes('old-retry-marker'),
      )
      await page.getByRole('button', { name: 'Retry' }).click()
      await page.waitForFunction(() => {
        const probe = window.__terminalHarness
        if (!probe || probe.socketCounts.opened !== 2) {
          return false
        }
        const visible = probe.getVisibleText()
        return visible.includes('保留行二 — café π') && !visible.includes('old-retry-marker')
      })
      const afterRetry = await getHarness(page)
      expect(afterRetry.socketCounts.closed).toBeGreaterThanOrEqual(1)
      expect(afterRetry.visible).toContain(retainedSample)
      expect(afterRetry.visible).not.toContain('old-retry-marker')
      const download = await downloadRetainedText(page)
      expect(download.text).toBe(afterRetry.visible)
      expect(download.text).not.toContain('old-retry-marker')
    } finally {
      await fixture.stop()
    }
  })

  test('switching endpoints replaces the buffer and excludes old text from downloads', async ({ page }) => {
    const first = await startFixture(['--retained-sample'])
    const second = await startFixture()
    try {
      await openHarness(page, first.url)
      await waitForRetainedSample(page)
      await page.evaluate((url) => window.__terminalHarness?.switchEndpoint(url), second.url)
      await page.waitForFunction(() => (window.__terminalHarness?.socketCounts.opened ?? 0) === 2)
      await page.waitForFunction(() => {
        const probe = window.__terminalHarness
        if (!probe) {
          return false
        }
        const visible = probe.getVisibleText()
        return visible.includes('BROWSER-CHALLENGE ready') && !visible.includes('RETAINED-LINE-ONE')
      })
      const after = await getHarness(page)
      expect(after.socketCounts.closed).toBeGreaterThanOrEqual(1)
      expect(after.visible).not.toContain('保留行二 — café π')
      const download = await downloadRetainedText(page)
      expect(download.text).toBe(after.visible)
      expect(download.text).toContain('BROWSER-CHALLENGE ready')
      expect(download.text).not.toContain('RETAINED-LINE-ONE')
      expect(download.text).not.toContain('保留行二 — café π')
    } finally {
      await first.stop()
      await second.stop()
    }
  })

  test('localizes action and scope and saves readable text in both locales', async ({ page }) => {
    const fixture = await startFixture(['--retained-sample'])
    try {
      for (const [language, label, scope] of [
        ['en-US', downloadLabel, downloadScope],
        ['zh-CN', chineseDownloadLabel, chineseDownloadScope],
      ] as const) {
        await openHarness(page, fixture.url, { lang: language })
        await waitForRetainedSample(page)
        const button = page.getByRole('button', { name: label })
        await expect(button).toBeVisible()
        await expect(button).toHaveAccessibleDescription(scope)
        await expect(page.getByText(scope)).toBeVisible()
        const state = await getHarness(page)

        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
        let focused = false
        for (let index = 0; index < 5; index += 1) {
          await page.keyboard.press('Tab')
          if (await button.evaluate((element) => element === document.activeElement)) {
            focused = true
            break
          }
        }
        expect(focused).toBe(true)
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.keyboard.press('Enter'),
        ])
        expect(download.suggestedFilename()).toBe('terminal.txt')
        const filePath = await download.path()
        if (!filePath) {
          throw new Error('download path unavailable')
        }
        const text = await readFile(filePath, 'utf8')
        expect(text).toBe(state.visible)
        expect(text).toContain(retainedSample)
      }
    } finally {
      await fixture.stop()
    }
  })

  test('unmount removes download access and reopening starts without old text', async ({ page }) => {
    const fixture = await startFixture(['--retained-sample'])
    try {
      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      await page.locator('.xterm').click()
      await page.keyboard.insertText('stale-typed-marker')
      await page.waitForFunction(() =>
        window.__terminalHarness?.getVisibleText().includes('stale-typed-marker'),
      )
      expect(await page.evaluate(() => window.__terminalHarness?.getVisibleText())).toContain('stale-typed-marker')

      await page.evaluate(() => window.__terminalHarnessRoot?.unmount())
      await page.waitForFunction(() => (window.__terminalHarness?.socketCounts.closed ?? 0) >= 1)
      await expect(page.getByRole('button', { name: downloadLabel })).toHaveCount(0)
      await expect(page.locator('.xterm')).toHaveCount(0)
      expect(await page.evaluate(() => window.__terminalHarness?.getVisibleText())).not.toContain('stale-typed-marker')

      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      const fresh = await getHarness(page)
      expect(fresh.visible).not.toContain('stale-typed-marker')
      const download = await downloadRetainedText(page)
      expect(download.text).toBe(fresh.visible)
      expect(download.text).not.toContain('stale-typed-marker')
      expect(download.text).toContain(retainedSample)
    } finally {
      await fixture.stop()
    }
  })

  test('contains download action and scope copy at narrow widths', async ({ page }) => {
    const fixture = await startFixture()
    try {
      for (const viewport of [
        { width: 320, height: 844 },
        { width: 390, height: 844 },
        { width: 1280, height: 900 },
      ]) {
        await page.setViewportSize(viewport)
        await openHarness(page, fixture.url)
        await expect(page.getByRole('button', { name: downloadLabel })).toBeVisible()
        await expect(page.getByText(downloadScope)).toBeVisible()
        const geometry = await page.evaluate(() => {
          const button = [...document.querySelectorAll('button')].find(
            (candidate) => candidate.textContent === 'Export current session',
          )
          const scope = [...document.querySelectorAll('p')].find(
            (candidate) => candidate.textContent?.startsWith('This saves a plain-text file'),
          )
          if (!button || !scope) {
            throw new Error('download controls missing')
          }
          const buttonRect = button.getBoundingClientRect()
          const scopeRect = scope.getBoundingClientRect()
          return {
            buttonLeft: buttonRect.left,
            buttonRight: buttonRect.right,
            scopeLeft: scopeRect.left,
            scopeRight: scopeRect.right,
            documentWidth: document.documentElement.scrollWidth,
          }
        })
        expect(geometry.buttonLeft).toBeGreaterThanOrEqual(0)
        expect(geometry.buttonRight).toBeLessThanOrEqual(viewport.width)
        expect(geometry.scopeLeft).toBeGreaterThanOrEqual(0)
        expect(geometry.scopeRight).toBeLessThanOrEqual(viewport.width)
        expect(geometry.documentWidth).toBeLessThanOrEqual(viewport.width)
      }
    } finally {
      await fixture.stop()
    }
  })

  test('contains Practice terminal download controls and inherits light/dark theme colors', async ({ page }) => {
    const fixture = await startFixture(['--retained-sample'])
    try {
      await mockPracticeTerminalGraphQL(page, fixture.url)
      await page.setViewportSize({ width: 320, height: 844 })
      for (const theme of ['light', 'dark'] as const) {
        await page.addInitScript((value) => localStorage.setItem('cryptography-learning-theme', value), theme)
        await page.goto('/practice/classical/affine')
        await expect(page.locator('body')).toHaveClass(theme === 'dark' ? /bp6-dark/ : /^(?!.*bp6-dark)/)
        await page.getByRole('button', { name: 'Web Endpoint 0' }).click()
        const card = page.locator('[data-terminal-card]')
        await expect(card.getByRole('button', { name: downloadLabel })).toBeVisible()
        await expect(card.getByText(downloadScope)).toBeVisible()
        const geometry = await card.evaluate((element) => {
          const card = element as HTMLElement
          const button = [...card.querySelectorAll('button')].find(
            (candidate) => candidate.textContent === 'Export current session',
          )
          const scope = [...card.querySelectorAll('p')].find(
            (candidate) => candidate.textContent?.startsWith('This saves a plain-text file'),
          )
          if (!button || !scope) {
            throw new Error('Practice terminal download controls missing')
          }
          const cardRect = card.getBoundingClientRect()
          const buttonRect = button.getBoundingClientRect()
          const scopeRect = scope.getBoundingClientRect()
          return {
            cardLeft: cardRect.left,
            cardRight: cardRect.right,
            buttonLeft: buttonRect.left,
            buttonRight: buttonRect.right,
            scopeLeft: scopeRect.left,
            scopeRight: scopeRect.right,
            buttonColor: getComputedStyle(button).color,
            scopeColor: getComputedStyle(scope).color,
            cardColor: getComputedStyle(card).color,
            cardBackground: getComputedStyle(card).backgroundColor,
            documentWidth: document.documentElement.scrollWidth,
          }
        })
        expect(geometry.cardLeft).toBeGreaterThanOrEqual(0)
        expect(geometry.cardRight).toBeLessThanOrEqual(320)
        expect(geometry.buttonLeft).toBeGreaterThanOrEqual(geometry.cardLeft)
        expect(geometry.buttonRight).toBeLessThanOrEqual(geometry.cardRight)
        expect(geometry.scopeLeft).toBeGreaterThanOrEqual(geometry.cardLeft)
        expect(geometry.scopeRight).toBeLessThanOrEqual(geometry.cardRight)
        expect(geometry.documentWidth).toBeLessThanOrEqual(320)
        expect(geometry.buttonColor).toBe(geometry.cardColor)
        expect(geometry.scopeColor).toBe(geometry.cardColor)
        expect(geometry.cardColor).toBe(theme === 'dark' ? 'rgb(246, 247, 249)' : 'rgb(24, 32, 38)')
        expect(geometry.cardBackground).toBe(theme === 'dark' ? 'rgb(41, 55, 66)' : 'rgb(255, 255, 255)')
        expect(contrastRatio(geometry.buttonColor, geometry.cardBackground)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(geometry.scopeColor, geometry.cardBackground)).toBeGreaterThanOrEqual(4.5)
      }
    } finally {
      await fixture.stop()
    }
  })
})
