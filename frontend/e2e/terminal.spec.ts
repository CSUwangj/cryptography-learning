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
const copyFailureHint = 'Could not copy the selected text. Copy it manually from the terminal.'
const copySuccessHint = 'Copied the selected text.'
const copyToastSelector = '.bp6-toast'
const copyMessageSelector = '.bp6-toast-message'
const copyContainerSelector = '.bp6-toast-container'
const fixtureEventPrefix = 'FIXTURE_EVENT '

type ControlledKeyChord = {
  key: string
  code: string
  keyCode: number
  modifiers: number
}

type RecordedKeydown = {
  key: string
  code: string
  keyCode: number
  ctrlKey: boolean
  shiftKey: boolean
  metaKey: boolean
  altKey: boolean
  defaultPrevented: boolean
}

declare global {
  interface Window {
    __terminalCopyClipboardReads?: number
    __terminalExecCommandCalls?: number
    __terminalKeydowns?: RecordedKeydown[]
    __terminalContextMenuCanceled?: boolean
    __terminalDispatchCopy?: (mode: 'empty' | 'seeded' | 'matching' | 'unattributed' | 'invalid' | 'missing') => CopyEventEvidence
    __terminalReadOnlyCopy?: ReadOnlyCopyEvidence
    __terminalStackFrames?: Array<{
      age: number | null
      olderText: number[]
      newerGate: number[]
      olderCenterHitsOwnGate: boolean
      newerOverlapsOlderText: boolean
      olderAnimations: number
    }>
    __terminalKeyboardCopyEvents?: CopyEventEvidence[]
    __terminalToastMotion?: ToastMotionEvidence[]
  }
}

type CopyEventEvidence = {
  mode: string
  before: string | null
  after: string | null
  defaultPrevented: boolean
  sharedData: boolean
}

type ReadOnlyCopyEvidence = CopyEventEvidence & {
  trustedPaste: boolean
  afterCanary: string
  setDataError: string | null
  xtermWrite: { format: string, value: string, error: string | null } | null
}

type ToastMotionEvidence = {
  text: string | null
  mountedAt: number
  removedAt?: number
  running: boolean
  transform: string
  opacity: string
  animations: Array<{ duration: number | string, easing: string, frames: ComputedKeyframe[] }>
}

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

async function mockPracticeTerminalGraphQL(page: Page, ...wsUrls: string[]) {
  const wsEndpoints = wsUrls.map((url) => {
    const endpoint = new URL(url)
    return { __typename: 'Endpoint', host: endpoint.hostname, port: Number(endpoint.port) }
  })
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
        wsEndpoints,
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
          wsEndpoints,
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

async function instrumentClipboardReads(page: Page) {
  await page.evaluate(() => {
    const clipboard = navigator.clipboard
    const original = clipboard.readText.bind(clipboard)
    let calls = 0
    clipboard.readText = async () => {
      calls += 1
      return original()
    }
    Object.defineProperty(window, '__terminalCopyClipboardReads', {
      configurable: true,
      get: () => calls,
    })
  })
}

async function selectTerminalColumns(
  page: Page,
  rootSelector: string,
  startColumn: number,
  endColumn: number,
  row = 0,
) {
  const geometry = await page.evaluate((selector) => {
    const root = document.querySelector(selector)
    const screen = root?.querySelector('.xterm-screen')
    const helper = root?.querySelector('.xterm-helper-textarea')
    const firstRow = root?.querySelector('.xterm-rows > div')
    if (
      !(screen instanceof HTMLElement)
      || !(helper instanceof HTMLElement)
      || !(firstRow instanceof HTMLElement)
    ) {
      throw new Error('terminal geometry missing')
    }
    const screenRect = screen.getBoundingClientRect()
    const helperRect = helper.getBoundingClientRect()
    const rowRect = firstRow.getBoundingClientRect()
    return {
      screenX: screenRect.x,
      screenY: screenRect.y,
      cellWidth: helperRect.width,
      rowHeight: rowRect.height,
    }
  }, rootSelector)
  const y = geometry.screenY + geometry.rowHeight * row + geometry.rowHeight / 2
  await page.mouse.move(geometry.screenX + geometry.cellWidth * startColumn, y)
  await page.mouse.down()
  await page.mouse.move(geometry.screenX + geometry.cellWidth * endColumn, y, { steps: 10 })
  await page.mouse.up()
  await page.waitForFunction((selector) => {
    const root = document.querySelector(selector)
    const layer = root?.querySelector('.xterm-selection')
    return (layer?.childElementCount ?? 0) > 0
  }, rootSelector)
}

async function selectTerminalRange(
  page: Page,
  rootSelector: string,
  startColumn: number,
  startRow: number,
  endColumn: number,
  endRow: number,
  { columnSelection = false } = {},
) {
  const geometry = await page.evaluate((selector) => {
    const root = document.querySelector(selector)
    const screen = root?.querySelector('.xterm-screen')
    const helper = root?.querySelector('.xterm-helper-textarea')
    const firstRow = root?.querySelector('.xterm-rows > div')
    if (
      !(screen instanceof HTMLElement)
      || !(helper instanceof HTMLElement)
      || !(firstRow instanceof HTMLElement)
    ) {
      throw new Error('terminal geometry missing')
    }
    const screenRect = screen.getBoundingClientRect()
    const helperRect = helper.getBoundingClientRect()
    const rowRect = firstRow.getBoundingClientRect()
    return {
      screenX: screenRect.x,
      screenY: screenRect.y,
      cellWidth: helperRect.width,
      rowHeight: rowRect.height,
    }
  }, rootSelector)
  const startX = geometry.screenX + geometry.cellWidth * startColumn
  const startY = geometry.screenY + geometry.rowHeight * startRow + geometry.rowHeight / 2
  const endX = geometry.screenX + geometry.cellWidth * endColumn
  const endY = geometry.screenY + geometry.rowHeight * endRow + geometry.rowHeight / 2
  await page.mouse.move(startX, startY)
  if (columnSelection) {
    await page.keyboard.down('Alt')
  }
  await page.mouse.down()
  await page.mouse.move(endX, endY, { steps: 12 })
  if (columnSelection) {
    // Column selection starts on mousedown; release Alt before xterm handles mouseup.
    await page.keyboard.up('Alt')
  }
  await page.mouse.up()
  await page.waitForFunction((selector) => {
    const root = document.querySelector(selector)
    const layer = root?.querySelector('.xterm-selection')
    return (layer?.childElementCount ?? 0) > 0
  }, rootSelector)
}

async function clearTerminalSelection(page: Page, rootSelector: string) {
  await page.locator(`${rootSelector} .xterm-screen`).click({ position: { x: 2, y: 2 } })
  await page.waitForFunction((selector) => {
    const root = document.querySelector(selector)
    const layer = root?.querySelector('.xterm-selection')
    return (layer?.childElementCount ?? 0) === 0
  }, rootSelector)
}

async function pasteIntoPlainTextField(page: Page): Promise<string> {
  await page.evaluate(() => {
    document.querySelector('#paste-probe')?.remove()
    const textarea = document.createElement('textarea')
    textarea.id = 'paste-probe'
    document.body.appendChild(textarea)
    textarea.focus()
  })
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+v`)
  await page.waitForFunction(() => {
    const textarea = document.querySelector('#paste-probe')
    return textarea instanceof HTMLTextAreaElement && textarea.value.length > 0
  }, undefined, { timeout: 5_000 })
  return page.evaluate(() => {
    const textarea = document.querySelector('#paste-probe')
    if (!(textarea instanceof HTMLTextAreaElement)) {
      throw new Error('paste probe missing')
    }
    const value = textarea.value
    textarea.remove()
    return value
  })
}

async function setDocumentExecCommandResult(page: Page, result: 'false' | 'undefined') {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: value === 'false' ? () => false : () => undefined,
    })
  }, result)
}

async function installTerminalCopyProbe(page: Page) {
  await page.evaluate(() => {
    window.__terminalDispatchCopy = (mode) => {
      const target = document.activeElement
      if (!target?.classList.contains('xterm-helper-textarea')) {
        throw new Error('focused terminal copy target missing')
      }
      const data = mode === 'missing' ? null : new DataTransfer()
      if (mode === 'seeded' || mode === 'matching') {
        data!.setData('text/plain', mode === 'seeded' ? 'old' : 'BROWSER-CHALLENGE')
      } else if (mode === 'unattributed') {
        data!.setData('text/plain', 'BROWSER-CHALLENGE')
        // Keep the exact seed but block the xterm write, without blocking the event.
        target.addEventListener('copy', (event) => {
          data!.setData = () => {}
          event.preventDefault()
        }, { once: true })
      } else if (mode === 'invalid') {
        const setData = data!.setData.bind(data)
        data!.setData = (type) => setData(type, 'invalid')
      }
      const before = data?.getData('text/plain') ?? null
      let observed: string | null = null
      let sharedData = false
      const observer = (event: Event) => {
        const clipboard = (event as ClipboardEvent).clipboardData ?? null
        sharedData = clipboard === data
        observed = clipboard?.getData('text/plain') ?? null
      }
      document.addEventListener('copy', observer, { once: true })
      const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', { value: data })
      try {
        target.dispatchEvent(event)
      } finally {
        document.removeEventListener('copy', observer)
      }
      return { mode, before, after: observed, defaultPrevented: event.defaultPrevented, sharedData }
    }
  })
}

async function watchToastMotion(page: Page) {
  await page.evaluate((selector) => {
    const entries: ToastMotionEvidence[] = []
    window.__terminalToastMotion = entries
    const active = new Map<Element, ToastMotionEvidence>()
    new MutationObserver(() => {
      const now = performance.now()
      for (const [element, record] of active) {
        if (!element.isConnected) {
          record.removedAt = now
          active.delete(element)
        }
      }
      for (const element of document.querySelectorAll(selector)) {
        if (active.has(element)) {
          continue
        }
        const gate = element.parentElement!
        const animations = gate.getAnimations({ subtree: true })
        const style = getComputedStyle(gate)
        const record = {
          text: element.textContent,
          mountedAt: now,
          running: animations.some((entry) => entry.playState === 'running'),
          transform: style.transform,
          opacity: style.opacity,
          animations: animations.flatMap((entry) => {
            if (!(entry.effect instanceof KeyframeEffect)) {
              return []
            }
            return [{ ...entry.effect.getTiming(), frames: entry.effect.getKeyframes() }]
          }),
        }
        entries.push(record)
        active.set(element, record)
      }
    }).observe(document.body, { childList: true, subtree: true })
  }, copyToastSelector)
}

function expectToastEntrance(record: ToastMotionEvidence, message: string) {
  expect(record.text).toBe(message)
  expect(record.running).toBe(true)
  expect(record.opacity).toBe('1')
  expect(record.transform).toBe('matrix(1, 0, 0, 1, 0, 60)')
  expect(record.animations).toHaveLength(1)
  const [animation] = record.animations
  expect(animation.duration).toBe(300)
  expect(animation.easing).toBe('cubic-bezier(0.54, 1.12, 0.38, 1.11)')
  expect(animation.frames.map(({ transform }) => transform)).toEqual(['translateY(60px)', 'translateY(0px)'])
  expect(animation.frames.every(({ opacity, scale }) => opacity === undefined && scale === undefined)).toBe(true)
}

async function waitForToastMotionToSettle(page: Page) {
  await page.waitForFunction((selector) =>
    [...document.querySelectorAll(selector)].every((element) =>
      element.parentElement!.getAnimations({ subtree: true }).length === 0),
  copyToastSelector)
}

async function instrumentExecCommandCalls(page: Page) {
  await page.evaluate(() => {
    window.__terminalExecCommandCalls = 0
    const original = document.execCommand.bind(document)
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: (...args: Parameters<typeof document.execCommand>) => {
        window.__terminalExecCommandCalls = (window.__terminalExecCommandCalls ?? 0) + 1
        return original(...args)
      },
    })
  })
}

async function recordKeydowns(page: Page) {
  await page.evaluate(() => {
    window.__terminalKeydowns = []
    window.addEventListener('keydown', (event) => {
      window.__terminalKeydowns?.push({
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        defaultPrevented: event.defaultPrevented,
      })
    })
  })
}

async function dispatchControlledKey(page: Page, chord: ControlledKeyChord) {
  const cdp = await page.context().newCDPSession(page)
  try {
    const base = {
      key: chord.key,
      code: chord.code,
      windowsVirtualKeyCode: chord.keyCode,
      modifiers: chord.modifiers,
    }
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  } finally {
    await cdp.detach()
  }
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

  test('copies selected terminal text with Ctrl+C without terminal input and keeps no-selection interrupt', async ({
    page,
  }, testInfo) => {
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await instrumentClipboardReads(page)
      const toast = page.locator(copyToastSelector)
      const toastContainer = page.locator(copyContainerSelector)
      const successHint = toast.locator(copyMessageSelector)
      await expect(toast).toHaveCount(0)
      await expect(toastContainer).toHaveCount(0)
      await expect(page.locator('[role="status"][aria-atomic="true"]')).toHaveCount(0)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      await selectTerminalColumns(page, 'body', 0, 17)
      const beforeCopy = await getHarness(page)

      const copyStartedAt = Date.now()
      await page.keyboard.press('Control+c')
      await expect(successHint).toBeVisible()
      await expect(successHint).toHaveText(copySuccessHint)
      await expect(toast).toHaveClass(/\bbp6-intent-success\b/)
      await expect(toastContainer).toHaveClass(/\bbp6-toast-container-bottom\b.*\bbp6-toast-container-in-portal\b/)
      const toastClasses = await toast.getAttribute('class')
      const containerClasses = await toastContainer.getAttribute('class')
      const successHintText = await successHint.textContent()
      const successHintRole = await successHint.getAttribute('role')
      const focusAfterCopy = await page.evaluate(() => document.activeElement?.className ?? '')
      const pastedText = await pasteIntoPlainTextField(page)
      const afterCopy = await getHarness(page)
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      const outboundWithSelection = afterCopy.outbound.slice(beforeCopy.outbound.length)
      const shortcutPayloadWithSelection = outboundWithSelection.join('')

      expect(successHintText).toBe(copySuccessHint)
      expect(successHintRole).toBe('alert')
      expect(focusAfterCopy).toContain('xterm-helper-textarea')
      expect(pastedText).toBe('BROWSER-CHALLENGE')
      expect(outboundWithSelection).toEqual([])
      expect(shortcutPayloadWithSelection).toBe('')
      expect(afterCopy.outbound.join('')).not.toContain('\u0003')
      expect(clipboardReads).toBe(0)

      await expect(toast).toHaveCount(0, { timeout: 4_000 })
      const autoDismissObservedMs = Date.now() - copyStartedAt
      const toastCountAfterDismiss = await toast.count()
      await expect(toastContainer).toHaveCount(0)
      expect(autoDismissObservedMs).toBeGreaterThanOrEqual(1500)
      expect(autoDismissObservedMs).toBeLessThan(4000)

      await clearTerminalSelection(page, 'body')
      await page.waitForFunction(() =>
        document.activeElement?.classList.contains('xterm-helper-textarea'),
      )
      const beforeInterrupt = await getHarness(page)
      await page.keyboard.press('Control+c')
      await page.waitForFunction(() =>
        window.__terminalHarness?.outbound.join('').includes('\u0003'),
      )
      const afterInterrupt = await getHarness(page)
      const outboundWithoutSelection = afterInterrupt.outbound.slice(beforeInterrupt.outbound.length)
      const interruptPayload = outboundWithoutSelection.join('')
      const interruptCount = interruptPayload.split('\u0003').length - 1
      await expect(toast).toHaveCount(0)
      const toastCountAfterInterrupt = await toast.count()

      expect(interruptPayload).toBe('\u0003')
      expect(interruptCount).toBe(1)
      expect(protocolHex(interruptPayload)).toBe('03')

      const evidence = {
        selectedText: 'BROWSER-CHALLENGE',
        pastedText,
        toastClasses,
        containerClasses,
        successHintText,
        successHintRole,
        focusAfterCopy,
        autoDismissObservedMs,
        toastCountAfterDismiss,
        toastCountAfterInterrupt,
        outboundWithSelection,
        outboundWithSelectionHex: protocolHex(shortcutPayloadWithSelection),
        shortcutBytesWithSelection: Buffer.byteLength(shortcutPayloadWithSelection, 'utf8'),
        outboundWithoutSelection,
        outboundWithoutSelectionHex: protocolHex(interruptPayload),
        interruptPayload,
        interruptCount,
        clipboardReads,
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-selection-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('native copy uses the exact real xterm write and never overrides a keyboard copy result (#172)', async ({ page }, testInfo) => {
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await instrumentClipboardReads(page)
      await installTerminalCopyProbe(page)
      await selectTerminalColumns(page, 'body', 0, 17)
      await watchToastMotion(page)
      const toast = page.locator(copyToastSelector)
      const hint = toast.getByRole('alert')
      await page.evaluate(() => {
        window.addEventListener('contextmenu', (event) => {
          window.__terminalContextMenuCanceled = event.defaultPrevented
        }, { once: true })
      })
      await instrumentExecCommandCalls(page)
      await page.locator('.xterm-screen').click({ button: 'right', position: { x: 8, y: 8 } })
      const rightClickCanceled = await page.evaluate(() => window.__terminalContextMenuCanceled)
      expect(rightClickCanceled).toBe(false)
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(toast).toHaveCount(0)
      const rightClickExecCalls = await page.evaluate(() => window.__terminalExecCommandCalls)
      expect(rightClickExecCalls).toBe(0)
      const selectionAfterRightClick = await page.locator('.xterm-selection > div').count()
      const reselectedAfterRightClick = selectionAfterRightClick === 0
      if (reselectedAfterRightClick) {
        await selectTerminalColumns(page, 'body', 0, 17)
      }
      await expect(page.locator('.xterm-selection > div').first()).toBeVisible()
      await expect(page.locator('.xterm-helper-textarea')).toBeFocused()

      const empty = await page.evaluate(() => window.__terminalDispatchCopy!('empty'))
      expect(empty).toEqual({
        mode: 'empty', before: '', after: 'BROWSER-CHALLENGE', defaultPrevented: true, sharedData: true,
      })
      await expect(hint).toHaveText(copySuccessHint)
      const seeded = await page.evaluate(() => window.__terminalDispatchCopy!('seeded'))
      expect(seeded).toEqual({ ...empty, mode: 'seeded', before: 'old' })
      await expect(hint).toHaveText(copySuccessHint)

      const keyboardResult = (result: boolean | undefined) => page.evaluate((outcome) => {
        window.__terminalKeyboardCopyEvents ??= []
        Object.defineProperty(document, 'execCommand', {
          configurable: true,
          value: () => {
            window.__terminalKeyboardCopyEvents!.push(window.__terminalDispatchCopy!('empty'))
            return outcome
          },
        })
      }, result)
      await keyboardResult(false)
      await page.keyboard.press('Control+c')
      await expect(hint).toHaveText(copyFailureHint)
      await waitForToastMotionToSettle(page)
      const invalid = await page.evaluate(() => (['unattributed', 'invalid', 'missing'] as const).map((mode) =>
        window.__terminalDispatchCopy!(mode)))
      expect(invalid).toEqual([
        { ...empty, mode: 'unattributed', before: 'BROWSER-CHALLENGE' },
        { ...empty, mode: 'invalid', after: 'invalid' },
        { ...empty, mode: 'missing', before: null, after: null },
      ])
      await expect(hint).toHaveText(copyFailureHint)
      await keyboardResult(undefined)
      await page.keyboard.press('Control+c')
      await expect(hint).toHaveText(copyFailureHint)
      const observations = await page.evaluate(() => ({
        keyboardEvents: window.__terminalKeyboardCopyEvents,
        motion: window.__terminalToastMotion!,
        clipboardReads: window.__terminalCopyClipboardReads,
        failureAnimationCount: document.querySelector('.bp6-toast')!.parentElement!.getAnimations({ subtree: true }).length,
      }))
      expect(observations.keyboardEvents).toEqual([empty, empty])
      expect(observations.motion.map(({ text }) => text)).toEqual([copySuccessHint, copySuccessHint, copyFailureHint])
      expect(observations.failureAnimationCount).toBe(0)
      expect(observations.clipboardReads).toBe(0)
      const outbound = (await getHarness(page)).outbound
      expect(outbound).toEqual([])
      const evidence = {
        mechanism: 'controlled ClipboardEvent with real xterm listener; clipboardData observed during delivery; headless browsers do not exercise native menu UI or OS clipboard here',
        rightClickCanceled, rightClickExecCalls, reselectedAfterRightClick, empty, seeded, invalid, outbound, ...observations,
      }
      await testInfo.attach('g172-native-copy.json', { body: JSON.stringify(evidence), contentType: 'application/json' })
      console.log(`[#172 native copy] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('a matching read-only payload preserves failure, but a writable one replaces it (#172)', async ({ page }, testInfo) => {
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await instrumentClipboardReads(page)
      await installTerminalCopyProbe(page)
      await copyWithNativeClipboard(page, 'BROWSER-CHALLENGE')
      await selectTerminalColumns(page, 'body', 0, 17)
      await setDocumentExecCommandResult(page, 'false')
      await page.keyboard.press('Control+c')
      const toast = page.locator(copyToastSelector)
      await expect(toast.getByRole('alert')).toHaveText(copyFailureHint)
      await waitForToastMotionToSettle(page)
      const failure = (await toast.elementHandle())!

      await page.evaluate(() => {
        // Borrow the actual read-only DataTransfer without pasting into xterm.
        window.addEventListener('paste', (paste) => {
          paste.preventDefault()
          paste.stopImmediatePropagation()
          const data = paste.clipboardData!
          const before = data.getData('text/plain')
          let setDataError: string | null = null
          try {
            data.setData('text/plain', 'read-only check')
          } catch (error) {
            setDataError = error instanceof DOMException ? error.name : String(error)
          }
          const afterCanary = data.getData('text/plain')
          const xtermWrites: Array<{ format: string, value: string, error: string | null }> = []
          const originalSetData = data.setData
          const originalDescriptor = Object.getOwnPropertyDescriptor(data, 'setData')
          Object.defineProperty(data, 'setData', {
            configurable: true,
            writable: true,
            value: function (this: DataTransfer, format: string, value: string) {
              try {
                originalSetData.call(this, format, value)
                xtermWrites.push({ format, value, error: null })
              } catch (error) {
                xtermWrites.push({ format, value, error: error instanceof DOMException ? error.name : String(error) })
                throw error
              }
            },
          })
          let observed: string | null = null
          let sharedData = false
          const observer = (event: Event) => {
            const clipboard = (event as ClipboardEvent).clipboardData ?? null
            sharedData = clipboard === data
            observed = clipboard?.getData('text/plain') ?? null
          }
          document.addEventListener('copy', observer, { once: true })
          const copy = new ClipboardEvent('copy', { bubbles: true, cancelable: true })
          Object.defineProperty(copy, 'clipboardData', { value: data })
          try {
            document.activeElement!.dispatchEvent(copy)
          } finally {
            document.removeEventListener('copy', observer)
            if (originalDescriptor) {
              Object.defineProperty(data, 'setData', originalDescriptor)
            } else {
              Reflect.deleteProperty(data, 'setData')
            }
          }
          window.__terminalReadOnlyCopy = {
            mode: 'read-only paste data', before, afterCanary, after: observed,
            defaultPrevented: copy.defaultPrevented, trustedPaste: paste.isTrusted, sharedData,
            setDataError, xtermWrite: xtermWrites[0] ?? null,
          }
        }, { capture: true, once: true })
      })
      await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+v`)
      await page.waitForFunction(() => window.__terminalReadOnlyCopy !== undefined)
      const readOnly = await page.evaluate(() => window.__terminalReadOnlyCopy!)
      expect([null, 'NoModificationAllowedError']).toContain(readOnly.setDataError)
      expect(readOnly).toEqual({
        mode: 'read-only paste data',
        before: 'BROWSER-CHALLENGE',
        afterCanary: 'BROWSER-CHALLENGE',
        after: 'BROWSER-CHALLENGE',
        defaultPrevented: true,
        trustedPaste: true,
        sharedData: true,
        setDataError: readOnly.setDataError,
        xtermWrite: {
          format: 'text/plain',
          value: 'BROWSER-CHALLENGE',
          error: readOnly.setDataError,
        },
      })
      const failurePreserved = await failure.evaluate((element) => element.isConnected)
      expect(failurePreserved).toBe(true)
      await expect(toast.getByRole('alert')).toHaveText(copyFailureHint)
      expect(await failure.evaluate((element) => element.parentElement!.getAnimations().length)).toBe(0)

      const matching = await page.evaluate(() => window.__terminalDispatchCopy!('matching'))
      expect(matching).toEqual({
        mode: 'matching', before: 'BROWSER-CHALLENGE', after: 'BROWSER-CHALLENGE',
        defaultPrevented: true, sharedData: true,
      })
      await expect(toast.getByRole('alert')).toHaveText(copySuccessHint)
      expect(await failure.evaluate((element) => element.isConnected)).toBe(false)
      const outbound = (await getHarness(page)).outbound
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads)
      expect(outbound).toEqual([])
      expect(clipboardReads).toBe(0)
      const evidence = { readOnly, failurePreserved, matching, outbound, clipboardReads }
      await testInfo.attach('g172-copy-read-only.json', { body: JSON.stringify(evidence), contentType: 'application/json' })
      console.log(`[#172 read-only copy] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  for (const platform of ['Linux x86_64', 'MacIntel']) {
    test(`app copy shortcuts on controlled ${platform} (#172)`, async ({ page, browserName }, testInfo) => {
      const fixture = await startFixture()
      try {
        await page.addInitScript((value) => Object.defineProperty(navigator, 'platform', { value }), platform)
        await openHarness(page, fixture.url)
        await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
        await selectTerminalColumns(page, 'body', 0, 17)
        const toast = page.locator(copyToastSelector)
        const hint = toast.getByRole('alert')
        await setDocumentExecCommandResult(page, 'false')
        await page.keyboard.press('Control+Insert')
        await expect(hint).toHaveText(copyFailureHint)
        const selectedRow = page.locator('.xterm-selection > div').first()
        await expect(selectedRow).toBeVisible()
        const selectionAfterFailure = await selectedRow.boundingBox()
        expect(selectionAfterFailure?.width).toBeGreaterThan(0)
        const failureClasses = await toast.getAttribute('class')
        expect(failureClasses).toContain('bp6-intent-danger')
        const mac = platform === 'MacIntel'
        let metaFailureObserved: boolean | undefined
        if (mac) {
          const insertFailure = await toast.elementHandle()
          await page.keyboard.press('Meta+c')
          await expect(hint).toHaveText(copyFailureHint)
          metaFailureObserved = await insertFailure!.evaluate((element) => !element.isConnected)
          expect(metaFailureObserved).toBe(true)
          expect(await selectedRow.boundingBox()).toEqual(selectionAfterFailure)
        }

        await page.evaluate(() => Reflect.deleteProperty(document, 'execCommand'))
        const copyKey = mac ? 'Meta+c' : 'Control+Insert'
        await page.keyboard.press(copyKey)
        const webkitMac = mac && browserName === 'webkit'
        if (webkitMac) {
          // Spoofed MacIntel makes WebKit's native execCommand return false while xterm
          // still writes clipboardData; #172 treats explicit false as the failure outcome.
          await expect(hint).toHaveText(copyFailureHint)
          expect(await selectedRow.boundingBox()).toEqual(selectionAfterFailure)
        } else {
          await expect(hint).toHaveText(copySuccessHint)
        }
        const pastedText = await pasteIntoPlainTextField(page)
        expect(pastedText).toBe('BROWSER-CHALLENGE')
        await clearTerminalSelection(page, 'body')
        await page.keyboard.press('Control+Insert')
        if (mac) {
          await page.keyboard.press('Meta+c')
        }
        await expect(toast).toHaveCount(0)
        const outbound = (await getHarness(page)).outbound
        expect(outbound).toEqual([])
        const evidence = {
          platform, copyKey, pastedText, outbound, failureClasses, selectionAfterFailure, metaFailureObserved,
          nativeCopyOutcome: webkitMac ? 'explicit-false' : 'success', absentSelectionToasts: await toast.count(),
        }
        await testInfo.attach('g172-shortcuts.json', { body: JSON.stringify(evidence), contentType: 'application/json' })
        console.log(`[#172 shortcuts] ${JSON.stringify(evidence)}`)
      } finally {
        await fixture.stop()
      }
    })
  }

  test('copy toasts enter on success, recopy and failure with no exit and a mount-based deadline (#172)', async ({ page }, testInfo) => {
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await selectTerminalColumns(page, 'body', 0, 17)
      await watchToastMotion(page)
      const toast = page.locator(copyToastSelector)
      const hint = toast.getByRole('alert')
      const readMotion = () => page.evaluate(() => window.__terminalToastMotion!)
      await page.keyboard.press('Control+c')
      await expect(hint).toHaveText(copySuccessHint)
      expectToastEntrance((await readMotion())[0], copySuccessHint)
      await waitForToastMotionToSettle(page)
      await page.keyboard.press('Control+c')
      await expect(hint).toHaveText(copySuccessHint)
      let motion = await readMotion()
      expectToastEntrance(motion[1], copySuccessHint)
      expect(motion[0].removedAt).toBe(motion[1].mountedAt)
      await page.waitForFunction((selector) => !document.querySelector(selector), copyToastSelector, { timeout: 3000 })
      motion = await readMotion()
      const totalFromMountMs = motion[1].removedAt! - motion[1].mountedAt
      expect(totalFromMountMs).toBeGreaterThanOrEqual(1950)
      expect(totalFromMountMs).toBeLessThan(2200)

      await page.keyboard.press('Control+c')
      await expect(hint).toHaveText(copySuccessHint)
      await setDocumentExecCommandResult(page, 'false')
      await page.keyboard.press('Control+c')
      await expect(hint).toHaveText(copyFailureHint)
      motion = await readMotion()
      expectToastEntrance(motion[3], copyFailureHint)
      expect(motion[2].removedAt).toBe(motion[3].mountedAt)
      await clearTerminalSelection(page, 'body')
      await expect(toast).toHaveCount(0)
      motion = await readMotion()
      const failureLifetimeMs = motion[3].removedAt! - motion[3].mountedAt
      expect(failureLifetimeMs).toBeLessThan(300)
      const evidence = { totalFromMountMs, failureLifetimeMs, motion }
      await testInfo.attach('g172-entrance-motion.json', { body: JSON.stringify(evidence), contentType: 'application/json' })
      console.log(`[#172 entrance motion] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('reduced motion starts copy feedback settled and preserves the mount-based deadline (#172)', async ({ page }, testInfo) => {
    const fixture = await startFixture()
    try {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await openHarness(page, fixture.url)
      await selectTerminalColumns(page, 'body', 0, 17)
      await watchToastMotion(page)
      await page.keyboard.press('Control+c')
      await expect(page.locator(copyToastSelector).getByRole('alert')).toHaveText(copySuccessHint)
      await page.waitForFunction((selector) => !document.querySelector(selector), copyToastSelector, { timeout: 3000 })
      const [record] = await page.evaluate(() => window.__terminalToastMotion!)
      expect(record.animations).toEqual([])
      expect(record.running).toBe(false)
      expect(record.transform).toBe('none')
      const totalFromMountMs = record.removedAt! - record.mountedAt
      expect(totalFromMountMs).toBeGreaterThanOrEqual(1950)
      expect(totalFromMountMs).toBeLessThan(2200)
      const evidence = { reducedMotion: 'reduce', totalFromMountMs, record }
      await testInfo.attach('g172-reduced-motion.json', { body: JSON.stringify(evidence), contentType: 'application/json' })
      console.log(`[#172 reduced motion] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('copies selected terminal text on a non-Latin Ctrl+C event and preserves the interrupt without selection', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium CDP Input.dispatchKeyEvent')
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await instrumentClipboardReads(page)
      await recordKeydowns(page)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      await selectTerminalColumns(page, 'body', 0, 17)
      const copyMessage = page.locator(copyMessageSelector)
      await expect(copyMessage).toHaveCount(0)
      const chord = { key: 'с', code: 'KeyC', keyCode: 67, modifiers: 2 }
      const beforeCopy = await getHarness(page)

      await dispatchControlledKey(page, chord)
      const keydownWithSelection = await page.evaluate(() => window.__terminalKeydowns?.at(-1) ?? null)
      const successHint = copyMessage
      await expect(successHint).toBeVisible()
      await expect(successHint).toHaveText(copySuccessHint)
      const successHintText = await successHint.textContent()
      const successHintRole = await successHint.getAttribute('role')
      const focusAfterCopy = await page.evaluate(() => document.activeElement?.className ?? '')
      const pastedText = await pasteIntoPlainTextField(page)
      const afterCopy = await getHarness(page)
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      const outboundWithSelection = afterCopy.outbound.slice(beforeCopy.outbound.length)
      const shortcutPayloadWithSelection = outboundWithSelection.join('')

      expect(pastedText).toBe('BROWSER-CHALLENGE')
      expect(outboundWithSelection).toEqual([])
      expect(shortcutPayloadWithSelection).toBe('')
      expect(clipboardReads).toBe(0)
      expect(successHintText).toBe(copySuccessHint)
      expect(successHintRole).toBe('alert')
      await expect(page.locator(copyToastSelector)).toHaveClass(/\bbp6-intent-success\b/)
      expect(focusAfterCopy).toContain('xterm-helper-textarea')
      expect(keydownWithSelection).toMatchObject({
        key: 'с',
        code: 'KeyC',
        keyCode: 67,
        ctrlKey: true,
        shiftKey: false,
        metaKey: false,
        altKey: false,
      })

      await clearTerminalSelection(page, 'body')
      await expect(copyMessage).toHaveCount(0)
      const toastCountAfterSelectionChange = await page.locator(copyToastSelector).count()
      expect(toastCountAfterSelectionChange).toBe(0)
      await page.waitForFunction(() =>
        document.activeElement?.classList.contains('xterm-helper-textarea'),
      )
      const beforeInterrupt = await getHarness(page)
      await dispatchControlledKey(page, chord)
      await page.waitForFunction(() =>
        window.__terminalHarness?.outbound.join('').includes('\u0003'),
      )
      const afterInterrupt = await getHarness(page)
      const outboundWithoutSelection = afterInterrupt.outbound.slice(beforeInterrupt.outbound.length)
      const interruptPayload = outboundWithoutSelection.join('')
      const interruptCount = interruptPayload.split('\u0003').length - 1

      expect(interruptPayload).toBe('\u0003')
      expect(interruptCount).toBe(1)
      expect(protocolHex(interruptPayload)).toBe('03')
      await expect(copyMessage).toHaveCount(0)

      const evidence = {
        controlledEvent: 'Chromium Input.dispatchKeyEvent rawKeyDown/keyUp with key с, code KeyC, keyCode 67, Ctrl modifier',
        chord,
        keydownWithSelection,
        selectedText: 'BROWSER-CHALLENGE',
        pastedText,
        successHintText,
        successHintRole,
        focusAfterCopy,
        toastCountAfterSelectionChange,
        outboundWithSelection,
        outboundWithSelectionHex: protocolHex(shortcutPayloadWithSelection),
        shortcutBytesWithSelection: Buffer.byteLength(shortcutPayloadWithSelection, 'utf8'),
        outboundWithoutSelection,
        outboundWithoutSelectionHex: protocolHex(interruptPayload),
        interruptPayload,
        interruptCount,
        clipboardReads,
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-non-latin-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-non-latin-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('keeps selection and copy-failure hint on no-result retry after controlled failure', async ({
    page,
  }, testInfo) => {
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await instrumentClipboardReads(page)
      const copyMessage = page.locator(copyMessageSelector)
      await expect(copyMessage).toHaveCount(0)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      await selectTerminalColumns(page, 'body', 0, 17)
      await setDocumentExecCommandResult(page, 'false')
      const beforeFailure = await getHarness(page)

      await page.keyboard.press('Control+c')
      const hint = copyMessage
      await expect(hint).toBeVisible()
      await expect(hint).toHaveText(copyFailureHint)
      const hintText = await hint.textContent()
      const hintRole = await hint.getAttribute('role')
      expect(hintRole).toBe('alert')
      const toast = page.locator(copyToastSelector)
      await expect(toast).toHaveClass(/\bbp6-intent-danger\b/)
      const toastClasses = await toast.getAttribute('class')
      const focusClass = await page.evaluate(() => document.activeElement?.className ?? '')
      const selection = await page.evaluate(() => {
        const layer = document.querySelector('.xterm-selection')
        const first = layer?.firstElementChild
        return {
          children: layer?.childElementCount ?? 0,
          width: first instanceof HTMLElement ? first.getBoundingClientRect().width : 0,
        }
      })
      const afterFailure = await getHarness(page)
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      const outboundWithFailure = afterFailure.outbound.slice(beforeFailure.outbound.length)
      const failurePayload = outboundWithFailure.join('')

      expect(focusClass).toContain('xterm-helper-textarea')
      expect(selection.children).toBeGreaterThan(0)
      expect(selection.width).toBeGreaterThan(0)
      expect(outboundWithFailure).toEqual([])
      expect(failurePayload).toBe('')
      expect(clipboardReads).toBe(0)

      await setDocumentExecCommandResult(page, 'undefined')
      await page.keyboard.press('Control+c')
      const retryHint = copyMessage
      await expect(retryHint).toBeVisible()
      await expect(retryHint).toHaveText(copyFailureHint)
      const toastCountAfterRetry = await page.locator(copyToastSelector).count()
      const hintTextAfterRetry = await retryHint.textContent()
      const retryFocusClass = await page.evaluate(() => document.activeElement?.className ?? '')
      const retrySelection = await page.evaluate(() => {
        const layer = document.querySelector('.xterm-selection')
        const first = layer?.firstElementChild
        return {
          children: layer?.childElementCount ?? 0,
          width: first instanceof HTMLElement ? first.getBoundingClientRect().width : 0,
        }
      })
      const afterRetry = await getHarness(page)
      const retryPastedText = await pasteIntoPlainTextField(page)
      const retryClipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      const outboundAfterRetry = afterRetry.outbound.slice(beforeFailure.outbound.length)
      const retryPayload = outboundAfterRetry.join('')

      expect(toastCountAfterRetry).toBe(1)
      expect(hintTextAfterRetry).toBe(hintText)
      expect(hintTextAfterRetry).toBe(copyFailureHint)
      expect(retryFocusClass).toContain('xterm-helper-textarea')
      expect(retrySelection.children).toBeGreaterThan(0)
      expect(retrySelection.width).toBeGreaterThan(0)
      expect(outboundAfterRetry).toEqual([])
      expect(retryPayload).toBe('')
      expect(retryPastedText).toBe('BROWSER-CHALLENGE')
      expect(retryClipboardReads).toBe(0)

      const evidence = {
        controlledFailure: 'document.execCommand overridden to return false in Chromium',
        selectedText: 'BROWSER-CHALLENGE',
        hintText,
        hintRole,
        toastClasses,
        focusAfterHint: focusClass,
        selectionLayerChildren: selection.children,
        selectionLayerWidth: selection.width,
        outboundWithFailure,
        outboundWithFailureHex: protocolHex(failurePayload),
        shortcutBytesWithFailure: Buffer.byteLength(failurePayload, 'utf8'),
        clipboardReads,
        noResultRetry: {
          controlledNoResult: 'document.execCommand overridden to return undefined after false failure in Chromium',
          toastCountAfterRetry,
          hintTextAfterRetry,
          hintPersistedAfterNoResultRetry: true,
          focusAfterRetry: retryFocusClass,
          selectionLayerChildrenAfterRetry: retrySelection.children,
          selectionLayerWidthAfterRetry: retrySelection.width,
          pastedTextAfterRetry: retryPastedText,
          outboundAfterRetry,
          outboundAfterRetryHex: protocolHex(retryPayload),
          shortcutBytesAfterRetry: Buffer.byteLength(retryPayload, 'utf8'),
          clipboardReadsAfterRetry: retryClipboardReads,
        },
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-failure-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-failure-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('keeps native copy and shows no message when browser copy returns no result', async ({
    page,
  }, testInfo) => {
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await instrumentClipboardReads(page)
      const copyMessage = page.locator(copyMessageSelector)
      await expect(copyMessage).toHaveCount(0)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      await selectTerminalColumns(page, 'body', 0, 17)
      await setDocumentExecCommandResult(page, 'undefined')
      const beforeCopy = await getHarness(page)

      await page.keyboard.press('Control+c')
      const focusClass = await page.evaluate(() => document.activeElement?.className ?? '')
      const pastedText = await pasteIntoPlainTextField(page)
      const afterCopy = await getHarness(page)
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      const outboundWithNoResult = afterCopy.outbound.slice(beforeCopy.outbound.length)
      const noResultPayload = outboundWithNoResult.join('')

      await expect(page.locator(copyToastSelector)).toHaveCount(0)
      const toastCountAfterNoResult = await page.locator(copyToastSelector).count()
      expect(pastedText).toBe('BROWSER-CHALLENGE')
      expect(outboundWithNoResult).toEqual([])
      expect(noResultPayload).toBe('')
      expect(clipboardReads).toBe(0)
      expect(focusClass).toContain('xterm-helper-textarea')
      expect(toastCountAfterNoResult).toBe(0)

      const evidence = {
        controlledNoResult: 'document.execCommand overridden to return undefined in Chromium',
        selectedText: 'BROWSER-CHALLENGE',
        pastedText,
        focusAfterShortcut: focusClass,
        toastCountAfterNoResult,
        outboundWithNoResult,
        shortcutPayloadWithNoResult: noResultPayload,
        shortcutBytesWithNoResult: Buffer.byteLength(noResultPayload, 'utf8'),
        clipboardReads,
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-no-result-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-no-result-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('leaves Ctrl+Shift+C and non-macOS Meta+C with a selection to existing handling', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium CDP Input.dispatchKeyEvent')
    const fixture = await startFixture()
    try {
      await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' }))
      await openHarness(page, fixture.url)
      await instrumentExecCommandCalls(page)
      await recordKeydowns(page)
      const copyMessage = page.locator(copyMessageSelector)
      await expect(copyMessage).toHaveCount(0)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      await selectTerminalColumns(page, 'body', 0, 17)
      const ctrlShift = { key: 'C', code: 'KeyC', keyCode: 67, modifiers: 10 }
      const meta = { key: 'c', code: 'KeyC', keyCode: 67, modifiers: 4 }
      const beforeChords = await getHarness(page)

      await dispatchControlledKey(page, ctrlShift)
      const afterCtrlShift = await getHarness(page)
      const keydownCtrlShift = await page.evaluate(() => window.__terminalKeydowns?.at(-1) ?? null)
      const outboundCtrlShift = afterCtrlShift.outbound.slice(beforeChords.outbound.length)
      const execCallsAfterCtrlShift = await page.evaluate(() => window.__terminalExecCommandCalls ?? 0)

      expect(keydownCtrlShift).toMatchObject({
        key: 'C',
        code: 'KeyC',
        keyCode: 67,
        ctrlKey: true,
        shiftKey: true,
        metaKey: false,
        altKey: false,
        defaultPrevented: false,
      })
      expect(execCallsAfterCtrlShift).toBe(0)
      expect(outboundCtrlShift).toEqual([])
      await expect(copyMessage).toHaveCount(0)

      await dispatchControlledKey(page, meta)
      const afterMeta = await getHarness(page)
      const keydownMeta = await page.evaluate(() => window.__terminalKeydowns?.at(-1) ?? null)
      const outboundMeta = afterMeta.outbound.slice(afterCtrlShift.outbound.length)
      const execCallsAfterMeta = await page.evaluate(() => window.__terminalExecCommandCalls ?? 0)
      const focusAfterChords = await page.evaluate(() => document.activeElement?.className ?? '')
      const selectionAfterChords = await page.evaluate(() =>
        document.querySelector('.xterm-selection')?.childElementCount ?? 0,
      )

      expect(keydownMeta).toMatchObject({
        key: 'c',
        code: 'KeyC',
        keyCode: 67,
        ctrlKey: false,
        shiftKey: false,
        metaKey: true,
        altKey: false,
        defaultPrevented: false,
      })
      expect(execCallsAfterMeta).toBe(0)
      expect(outboundMeta).toEqual([])
      expect(focusAfterChords).toContain('xterm-helper-textarea')
      expect(selectionAfterChords).toBeGreaterThan(0)
      await expect(copyMessage).toHaveCount(0)
      const toastCountAfterChords = await page.locator(copyToastSelector).count()
      expect(toastCountAfterChords).toBe(0)

      const evidence = {
        controlledEvents: 'Chromium Input.dispatchKeyEvent rawKeyDown/keyUp at modifiers 10 (Ctrl+Shift) and 4 (Meta)',
        chords: { ctrlShift, meta },
        keydownCtrlShift,
        keydownMeta,
        selectedText: 'BROWSER-CHALLENGE',
        outboundCtrlShift,
        outboundCtrlShiftHex: protocolHex(outboundCtrlShift.join('')),
        outboundMeta,
        outboundMetaHex: protocolHex(outboundMeta.join('')),
        execCommandCalls: {
          afterCtrlShift: execCallsAfterCtrlShift,
          afterMeta: execCallsAfterMeta,
        },
        focusAfterChords,
        selectionLayerChildrenAfterChords: selectionAfterChords,
        toastCountAfterChords,
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-chords-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-chords-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('preserves remapped logical Ctrl+M and Ctrl+J control bytes when terminal text is selected', async ({
    page,
    browserName,
  }, testInfo) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium CDP Input.dispatchKeyEvent')
    const fixture = await startFixture()
    try {
      await openHarness(page, fixture.url)
      await instrumentClipboardReads(page)
      await instrumentExecCommandCalls(page)
      const copyMessage = page.locator(copyMessageSelector)
      await expect(copyMessage).toHaveCount(0)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      const chords = [
        { key: 'm', code: 'KeyC', keyCode: 77, modifiers: 2, expected: '\r', expectedHex: '0d' },
        { key: 'j', code: 'KeyC', keyCode: 74, modifiers: 2, expected: '\n', expectedHex: '0a' },
      ]
      const observations: Array<Record<string, unknown>> = []

      for (const chord of chords) {
        await selectTerminalColumns(page, 'body', 0, 17)
        await page.waitForFunction(() =>
          document.activeElement?.classList.contains('xterm-helper-textarea'),
        )
        const beforeChord = await getHarness(page)

        await dispatchControlledKey(page, chord)
        await page.waitForFunction(
          (previousLength) => (window.__terminalHarness?.outbound.length ?? 0) > previousLength,
          beforeChord.outbound.length,
        )
        const afterChord = await getHarness(page)
        const outbound = afterChord.outbound.slice(beforeChord.outbound.length)
        const payload = outbound.join('')
        const payloadCount = payload.split(chord.expected).length - 1
        const selectionLayerChildren = await page.evaluate(() =>
          document.querySelector('.xterm-selection')?.childElementCount ?? 0,
        )
        const toastCount = await page.locator(copyToastSelector).count()
        const execCommandCalls = await page.evaluate(() =>
          window.__terminalExecCommandCalls ?? 0,
        )
        const clipboardAfterChord = await pasteIntoPlainTextField(page)

        expect(payload).toBe(chord.expected)
        expect(payloadCount).toBe(1)
        expect(protocolHex(payload)).toBe(chord.expectedHex)
        expect(toastCount).toBe(0)
        expect(execCommandCalls).toBe(0)
        expect(clipboardAfterChord).toBe('STALE-CLIPBOARD')
        observations.push({
          chord: {
            key: chord.key,
            code: chord.code,
            keyCode: chord.keyCode,
            modifiers: chord.modifiers,
          },
          selectedText: 'BROWSER-CHALLENGE',
          outbound,
          payload,
          payloadHex: protocolHex(payload),
          payloadBytes: Buffer.byteLength(payload, 'utf8'),
          payloadCount,
          selectionLayerChildrenAfterChord: selectionLayerChildren,
          toastCountAfterChord: toastCount,
          execCommandCallsAfterChord: execCommandCalls,
          clipboardAfterChord,
        })
      }

      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      expect(clipboardReads).toBe(0)
      const evidence = {
        controlledEvents: 'Chromium Input.dispatchKeyEvent rawKeyDown/keyUp at modifiers 2 with code KeyC and logical keys/keyCodes',
        observations,
        clipboardReads,
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-remapped-control-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-remapped-control-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('sends only the Ctrl+C interrupt for a zero-width Alt-drag selection', async ({ page }, testInfo) => {
    const fixture = await startFixture(['--retained-sample'])
    try {
      await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }))
      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      await instrumentExecCommandCalls(page)
      await instrumentClipboardReads(page)
      await selectTerminalRange(page, 'body', 0, 0, 0, 2, { columnSelection: true })
      const range = await page.locator('.xterm-selection > div').first().boundingBox()
      expect(range?.width).toBe(0)
      expect(range?.height).toBeGreaterThan(0)
      const helper = page.locator('.xterm-helper-textarea')
      await expect(helper).toBeFocused()
      const helperValueWithEmptyRange = await helper.inputValue()
      expect(helperValueWithEmptyRange).toBe('')
      const before = (await getHarness(page)).outbound.length
      const toast = page.locator(copyToastSelector)

      await page.keyboard.press('Control+Insert')
      await page.keyboard.press('Meta+c')
      const emptyShortcutFrames = (await getHarness(page)).outbound.slice(before)
      expect(emptyShortcutFrames).toEqual([])
      await expect(toast).toHaveCount(0)
      await page.keyboard.press('Control+c')
      const execCommandCalls = await page.evaluate(() => window.__terminalExecCommandCalls ?? 0)
      expect(execCommandCalls).toBe(0)
      await expect(toast).toHaveCount(0)
      await expect.poll(async () => (await getHarness(page)).outbound.slice(before)).toEqual(['\u0003'])
      const withEmptyRange = (await getHarness(page)).outbound.slice(before)

      await clearTerminalSelection(page, 'body')
      await page.keyboard.press('Control+c')
      await expect.poll(async () => (await getHarness(page)).outbound.slice(before)).toEqual(['\u0003', '\u0003'])
      await expect(toast).toHaveCount(0)
      const afterClearing = (await getHarness(page)).outbound.slice(before + withEmptyRange.length)
      const execCommandCallsAfterClearing = await page.evaluate(() => window.__terminalExecCommandCalls ?? 0)
      expect(execCommandCallsAfterClearing).toBe(0)
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      expect(clipboardReads).toBe(0)

      const evidence = {
        range,
        helperValueWithEmptyRange,
        focus: await helper.evaluate((element) => document.activeElement === element),
        withEmptyRangeHex: withEmptyRange.map(protocolHex),
        emptyShortcutFrames,
        afterClearingHex: afterClearing.map(protocolHex),
        execCommandCalls,
        execCommandCallsAfterClearing,
        toastCount: await toast.count(),
        clipboardReads,
      }
      await testInfo.attach('terminal-copy-empty-column-evidence.json', {
        body: Buffer.from(JSON.stringify(evidence, null, 2)),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-empty-column-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('clears the copy hint when Alt-drag changes the selection text at the same endpoints', async ({
    page,
  }, testInfo) => {
    const fixture = await startFixture(['--retained-sample'])
    try {
      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      await instrumentClipboardReads(page)
      const copyMessage = page.locator(copyMessageSelector)
      const helper = page.locator('.xterm-helper-textarea')
      const dragSameRange = () => selectTerminalRange(page, 'body', 2, 0, 5, 1)
      const beforeCopy = await getHarness(page)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      await dragSameRange()
      await page.keyboard.press('Control+c')
      const normalPaste = await pasteIntoPlainTextField(page)
      expect(normalPaste).toBe('OWSER-CHALLENGE ready\nRETAI')

      await helper.focus()
      await setDocumentExecCommandResult(page, 'false')
      await page.keyboard.press('Control+c')
      await expect(copyMessage).toHaveText(copyFailureHint)
      await dragSameRange()
      await expect(copyMessage).toHaveText(copyFailureHint)
      const hintAfterUnchangedDrag = await copyMessage.textContent()
      const beforeAltDrag = await getHarness(page)

      await page.keyboard.down('Alt')
      try {
        await dragSameRange()
      } finally {
        await page.keyboard.up('Alt')
      }
      await expect(copyMessage).toHaveCount(0)
      await expect(helper).toBeFocused()
      const toastCountAfterAltDrag = await page.locator(copyToastSelector).count()
      const afterAltDrag = await getHarness(page)
      const inboundDuringAltDrag = afterAltDrag.inbound.slice(beforeAltDrag.inbound.length)
      const resizeDuringAltDrag = afterAltDrag.resizeEvents.slice(beforeAltDrag.resizeEvents.length)
      const outboundBeforeRecopy = afterAltDrag.outbound.slice(beforeCopy.outbound.length)
      expect(inboundDuringAltDrag).toEqual([])
      expect(resizeDuringAltDrag).toEqual([])
      expect(outboundBeforeRecopy).toEqual([])
      const focusAfterAltDrag = await page.evaluate(() => document.activeElement?.className ?? '')

      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'execCommand')
      })
      await page.keyboard.press('Control+c')
      const columnPaste = await pasteIntoPlainTextField(page)
      expect(columnPaste).toBe('OWS\nTAI')
      const outboundAfterRecopy = (await getHarness(page)).outbound.slice(beforeCopy.outbound.length)
      expect(outboundAfterRecopy).toEqual([])
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      expect(clipboardReads).toBe(0)

      const evidence = {
        controlledFailure: 'document.execCommand overridden to return false',
        start: { column: 2, row: 0 },
        end: { column: 5, row: 1 },
        normalPaste,
        columnPaste,
        hintAfterUnchangedDrag,
        toastCountAfterAltDrag,
        focusAfterAltDrag,
        inboundDuringAltDrag,
        resizeDuringAltDrag,
        outboundBeforeRecopy,
        outboundAfterRecopy,
        clipboardReads,
      }
      await testInfo.attach('terminal-copy-column-selection-evidence.json', {
        body: Buffer.from(JSON.stringify(evidence, null, 2)),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-column-selection-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('clears the copy hint when scrollback output evicts the terminal selection', async ({
    page,
  }, testInfo) => {
    const fixture = await startFixture(['--burst-lines', '1100', '--burst-delay-ms', '2000'])
    try {
      await openHarness(page, fixture.url)
      await instrumentClipboardReads(page)
      const copyMessage = page.locator(copyMessageSelector)
      await expect(copyMessage).toHaveCount(0)
      await selectTerminalColumns(page, 'body', 0, 17)
      await setDocumentExecCommandResult(page, 'false')
      const beforeEviction = await getHarness(page)

      await page.keyboard.press('Control+c')
      await expect(copyMessage).toBeVisible()
      await expect(copyMessage).toHaveText(copyFailureHint)
      const hintTextBeforeEviction = await copyMessage.textContent()
      const focusAfterHint = await page.evaluate(() => document.activeElement?.className ?? '')
      const selectionState = () => page.evaluate(() => {
        const layer = document.querySelector('.xterm-selection')
        const first = layer?.firstElementChild
        return {
          renderedSelectionChildren: layer?.childElementCount ?? 0,
          renderedSelectionWidth: first instanceof HTMLElement
            ? first.getBoundingClientRect().width
            : 0,
          visibleText: window.__terminalHarness?.getVisibleText() ?? '',
        }
      })
      const before = await selectionState()
      expect(before.renderedSelectionChildren).toBeGreaterThan(0)
      expect(before.renderedSelectionWidth).toBeGreaterThan(0)
      expect(before.visibleText).toContain('BROWSER-CHALLENGE')

      await page.waitForFunction(() => {
        const probe = window.__terminalHarness
        return Boolean(probe && !probe.getVisibleText().includes('BROWSER-CHALLENGE'))
      })
      await expect(copyMessage).toHaveCount(0)
      const toastCountAfterEviction = await page.locator(copyToastSelector).count()
      const focusAfterEviction = await page.evaluate(() => document.activeElement?.className ?? '')
      const after = await selectionState()
      const afterEviction = await getHarness(page)
      const outboundAfterEviction = afterEviction.outbound.slice(beforeEviction.outbound.length)
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      expect(toastCountAfterEviction).toBe(0)
      expect(after.renderedSelectionChildren).toBe(0)
      expect(after.visibleText).not.toContain('BROWSER-CHALLENGE')
      expect(after.visibleText).toContain('BURST-LINE')
      expect(focusAfterEviction).toContain('xterm-helper-textarea')
      expect(outboundAfterEviction).toEqual([])
      expect(clipboardReads).toBe(0)

      const evidence = {
        controlledFailure: 'document.execCommand overridden to return false in Chromium',
        scrollbackBurst: { lines: 1100, delayMs: 2000 },
        hintTextBeforeEviction,
        focusAfterHint,
        renderedSelectionChildrenBeforeEviction: before.renderedSelectionChildren,
        renderedSelectionWidthBeforeEviction: before.renderedSelectionWidth,
        bannerVisibleBeforeEviction: before.visibleText.includes('BROWSER-CHALLENGE'),
        toastCountAfterEviction,
        renderedSelectionChildrenAfterEviction: after.renderedSelectionChildren,
        renderedSelectionWidthAfterEviction: after.renderedSelectionWidth,
        bannerVisibleAfterEviction: after.visibleText.includes('BROWSER-CHALLENGE'),
        burstLineVisibleAfterEviction: after.visibleText.includes('BURST-LINE'),
        focusAfterEviction,
        outboundAfterEviction,
        outboundAfterEvictionHex: protocolHex(outboundAfterEviction.join('')),
        clipboardReads,
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-eviction-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-eviction-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('clears the copy hint on partial scrollback selection eviction', async ({
    page,
  }, testInfo) => {
    const calibration = await startFixture()
    let rows: number
    try {
      await openHarness(page, calibration.url)
      rows = await page.locator('.xterm-rows > div').count()
    } finally {
      await calibration.stop()
    }
    const burstLines = rows + 997
    const fixture = await startFixture([
      '--retained-sample',
      '--burst-lines',
      String(burstLines),
      '--burst-delay-ms',
      '2000',
    ])
    try {
      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      expect(await page.locator('.xterm-rows > div').count()).toBe(rows)
      await instrumentClipboardReads(page)
      const copyMessage = page.locator(copyMessageSelector)
      await expect(copyMessage).toHaveCount(0)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      await selectTerminalRange(page, 'body', 0, 0, 20, 2)
      await setDocumentExecCommandResult(page, 'false')
      const beforeEviction = await getHarness(page)

      await page.keyboard.press('Control+c')
      await expect(copyMessage).toBeVisible()
      await expect(copyMessage).toHaveText(copyFailureHint)
      const hintTextBeforeEviction = await copyMessage.textContent()
      const focusAfterHint = await page.evaluate(() => document.activeElement?.className ?? '')
      const selectionState = () => page.evaluate(() => {
        const layer = document.querySelector('.xterm-selection')
        const first = layer?.firstElementChild
        const textarea = document.querySelector('.xterm-helper-textarea')
        return {
          renderedSelectionChildren: layer?.childElementCount ?? 0,
          renderedSelectionWidth: first instanceof HTMLElement
            ? first.getBoundingClientRect().width
            : 0,
          textareaValue: textarea instanceof HTMLTextAreaElement ? textarea.value : null,
          visibleText: window.__terminalHarness?.getVisibleText() ?? '',
        }
      })
      const before = await selectionState()
      expect(before.renderedSelectionChildren).toBeGreaterThan(0)
      expect(before.renderedSelectionWidth).toBeGreaterThan(0)
      expect(before.visibleText).toContain('BROWSER-CHALLENGE')
      expect(before.visibleText).toContain('RETAINED-LINE-ONE')
      expect(before.visibleText).toContain('保留行二 — café π')

      await page.waitForFunction(() => {
        const text = window.__terminalHarness?.getVisibleText() ?? ''
        return !text.includes('BROWSER-CHALLENGE') && text.includes('RETAINED-LINE-ONE')
      }, undefined, { timeout: 10_000 })
      await expect(copyMessage).toHaveCount(0)
      const toastCountAfterEviction = await page.locator(copyToastSelector).count()
      const focusAfterEviction = await page.evaluate(() => document.activeElement?.className ?? '')
      const after = await selectionState()
      const afterEviction = await getHarness(page)
      const outboundAfterEviction = afterEviction.outbound.slice(beforeEviction.outbound.length)
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)

      expect(after.visibleText).not.toContain('BROWSER-CHALLENGE')
      expect(after.visibleText).toContain('RETAINED-LINE-ONE')
      expect(after.visibleText).toContain('保留行二 — café π')
      expect(after.visibleText).toContain('BURST-LINE')
      expect(toastCountAfterEviction).toBe(0)
      expect(focusAfterEviction).toContain('xterm-helper-textarea')
      expect(outboundAfterEviction).toEqual([])
      expect(clipboardReads).toBe(0)

      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'execCommand')
      })
      await page.keyboard.press('Control+c')
      await expect(copyMessage).toHaveText(copySuccessHint)
      const remainingSelectionTextAfterEviction = await pasteIntoPlainTextField(page)
      const afterRecopy = await getHarness(page)
      const outboundAfterRecopy = afterRecopy.outbound.slice(beforeEviction.outbound.length)
      const clipboardReadsAfterRecopy = await page.evaluate(() =>
        window.__terminalCopyClipboardReads ?? 0,
      )
      expect(remainingSelectionTextAfterEviction).toBe('RETAINED-LINE-ONE\n保留行二 — café π')
      expect(remainingSelectionTextAfterEviction).not.toContain('BROWSER-CHALLENGE')
      expect(outboundAfterRecopy).toEqual([])
      expect(clipboardReadsAfterRecopy).toBe(0)

      const evidence = {
        controlledFailure: 'document.execCommand overridden to return false in Chromium',
        rows,
        scrollbackBurst: {
          lines: burstLines,
          delayMs: 2000,
          retainedLines: 2,
          expectedTrimmedLines: 1,
        },
        selectedTextBeforeEviction: before.textareaValue,
        hintTextBeforeEviction,
        focusAfterHint,
        renderedSelectionChildrenBeforeEviction: before.renderedSelectionChildren,
        renderedSelectionWidthBeforeEviction: before.renderedSelectionWidth,
        bannerVisibleBeforeEviction: before.visibleText.includes('BROWSER-CHALLENGE'),
        retainedLineVisibleBeforeEviction: before.visibleText.includes('RETAINED-LINE-ONE'),
        toastCountAfterEviction,
        renderedSelectionChildrenAfterEvictionBeforeRecopy: after.renderedSelectionChildren,
        renderedSelectionWidthAfterEvictionBeforeRecopy: after.renderedSelectionWidth,
        bannerVisibleAfterEviction: after.visibleText.includes('BROWSER-CHALLENGE'),
        retainedLineVisibleAfterEviction: after.visibleText.includes('RETAINED-LINE-ONE'),
        burstLineVisibleAfterEviction: after.visibleText.includes('BURST-LINE'),
        focusAfterEviction,
        outboundAfterEviction,
        outboundAfterEvictionHex: protocolHex(outboundAfterEviction.join('')),
        clipboardReads,
        remainingSelectionTextAfterEviction,
        copyMessageTextAfterRecopy: await copyMessage.textContent(),
        outboundAfterRecopy,
        outboundAfterRecopyHex: protocolHex(outboundAfterRecopy.join('')),
        clipboardReadsAfterRecopy,
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-partial-eviction-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-partial-eviction-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })

  test('keeps the copy hint when reselecting the same cells after scrollback trims unselected output', async ({
    page,
  }, testInfo) => {
    const calibration = await startFixture()
    let rows: number
    try {
      await openHarness(page, calibration.url)
      rows = await page.locator('.xterm-rows > div').count()
    } finally {
      await calibration.stop()
    }
    const burstLines = rows + 997
    const fixture = await startFixture([
      '--retained-sample',
      '--burst-lines',
      String(burstLines),
      '--burst-delay-ms',
      '2000',
    ])
    try {
      await openHarness(page, fixture.url)
      await waitForRetainedSample(page)
      expect(await page.locator('.xterm-rows > div').count()).toBe(rows)
      await instrumentClipboardReads(page)
      const copyMessage = page.locator(copyMessageSelector)
      await expect(copyMessage).toHaveCount(0)
      await copyWithNativeClipboard(page, 'STALE-CLIPBOARD')
      await selectTerminalRange(page, 'body', 20, 2, 0, 1)
      await setDocumentExecCommandResult(page, 'false')
      const beforeTrim = await getHarness(page)
      expect(beforeTrim.visible).toContain('BROWSER-CHALLENGE')
      expect(beforeTrim.visible).toContain(retainedSample)

      await page.keyboard.press('Control+c')
      await expect(copyMessage).toBeVisible()
      await expect(copyMessage).toHaveText(copyFailureHint)
      const hintBeforeTrim = await copyMessage.textContent()

      await page.waitForFunction(() => {
        const text = window.__terminalHarness?.getVisibleText() ?? ''
        return !text.includes('BROWSER-CHALLENGE') && text.includes('BURST-LINE')
      }, undefined, { timeout: 10_000 })
      const afterTrim = await getHarness(page)
      expect(afterTrim.visible).not.toContain('BROWSER-CHALLENGE')
      expect(afterTrim.visible).toContain(retainedSample)
      expect(await page.locator('.xterm-rows > div').count()).toBe(rows)
      await expect(copyMessage).toHaveText(copyFailureHint)
      const hintAfterTrim = await copyMessage.textContent()
      const focusAfterTrim = await page.evaluate(() => document.activeElement?.className ?? '')
      expect(focusAfterTrim).toContain('xterm-helper-textarea')
      const outboundAfterTrim = afterTrim.outbound.slice(beforeTrim.outbound.length)
      expect(outboundAfterTrim).toEqual([])

      await page.locator('.xterm-screen').hover()
      const scrollbar = page.locator('.xterm-scrollable-element > .scrollbar.vertical')
      const track = await scrollbar.boundingBox()
      const thumb = await scrollbar.locator('.slider').boundingBox()
      if (!track || !thumb) {
        throw new Error('terminal scrollbar missing')
      }
      const x = thumb.x + thumb.width / 2
      await page.mouse.move(x, thumb.y + thumb.height / 2)
      await page.mouse.down()
      await page.mouse.move(x, track.y + 1, { steps: 10 })
      await page.mouse.up()
      await expect(page.locator('.xterm-rows > div').first()).toHaveText('RETAINED-LINE-ONE')
      await selectTerminalRange(page, 'body', 20, 1, 0, 0)
      await expect(copyMessage).toHaveText(copyFailureHint)
      const hintAfterIdenticalDrag = await copyMessage.textContent()
      const focusAfterIdenticalDrag = await page.evaluate(() => document.activeElement?.className ?? '')
      expect(focusAfterIdenticalDrag).toBe(focusAfterTrim)
      const outboundAfterIdenticalDrag = (await getHarness(page)).outbound.slice(beforeTrim.outbound.length)
      expect(outboundAfterIdenticalDrag).toEqual([])

      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'execCommand')
      })
      await page.keyboard.press('Control+c')
      await expect(copyMessage).toHaveText(copySuccessHint)
      const pasted = await pasteIntoPlainTextField(page)
      expect(pasted).toBe(retainedSample)
      const afterRecopy = await getHarness(page)
      const outboundAfterRecopy = afterRecopy.outbound.slice(beforeTrim.outbound.length)
      expect(outboundAfterRecopy).toEqual([])
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      expect(clipboardReads).toBe(0)

      const evidence = {
        controlledFailure: 'document.execCommand overridden to return false in Chromium',
        rows,
        scrollbackBurst: { lines: burstLines, delayMs: 2000 },
        bannerRetainedBeforeTrim: beforeTrim.visible.includes('BROWSER-CHALLENGE'),
        bannerRetainedAfterTrim: afterTrim.visible.includes('BROWSER-CHALLENGE'),
        sampleRetainedAfterTrim: afterTrim.visible.includes(retainedSample),
        hintBeforeTrim,
        hintAfterTrim,
        focusAfterTrim,
        outboundAfterTrim,
        identicalBackwardDrag: {
          beforeTrim: { start: [20, 2], end: [0, 1] },
          afterTrim: { start: [20, 1], end: [0, 0] },
          hint: hintAfterIdenticalDrag,
          focus: focusAfterIdenticalDrag,
          outbound: outboundAfterIdenticalDrag,
        },
        pasted,
        outboundAfterRecopy,
        clipboardReads,
      }
      await testInfo.attach('terminal-copy-intact-rebase-evidence.json', {
        body: Buffer.from(JSON.stringify(evidence, null, 2)),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-intact-rebase-evidence] ${JSON.stringify(evidence)}`)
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
      await expect(page.getByRole('status').filter({ hasText: 'Disconnected from Challenge' })).toContainText('Disconnected from Challenge')
      await page.locator('.xterm').click()
      await page.waitForFunction(() =>
        document.activeElement?.classList.contains('xterm-helper-textarea'),
      )
      const beforeDisabledCtrlC = await getHarness(page)
      await page.keyboard.press('Control+c')
      await page.waitForTimeout(50)
      const afterDisabledCtrlC = await getHarness(page)
      expect(afterDisabledCtrlC.outbound).toEqual(beforeDisabledCtrlC.outbound)
      await expect(page.getByText(copySuccessHint)).toHaveCount(0)
      await expect(page.getByText(copyFailureHint)).toHaveCount(0)
      await expect(page.locator(copyToastSelector)).toHaveCount(0)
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
      await expect(page.getByRole('status').filter({ hasText: 'Disconnected from Challenge' })).toContainText('Disconnected from Challenge')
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
      await expect(page.getByRole('status').filter({ hasText: 'Disconnected from Challenge' })).toContainText('Disconnected from Challenge')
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

  test('stacks concurrent copy toasts for two Practice terminals at 320 pixels', async ({ page }, testInfo) => {
    const fixtures = await Promise.all([startFixture(), startFixture()])
    try {
      await mockPracticeTerminalGraphQL(page, ...fixtures.map((fixture) => fixture.url))
      await page.setViewportSize({ width: 320, height: 844 })
      const outbound: Array<string | Buffer> = []
      page.on('websocket', (socket) => {
        socket.on('framesent', ({ payload }) => outbound.push(payload))
      })
      await page.goto('/practice/classical/affine')
      await instrumentClipboardReads(page)
      await page.getByRole('button', { name: 'Web Endpoint 0' }).click()
      await page.getByRole('button', { name: 'Web Endpoint 1' }).click()
      const upperSelector = '[data-terminal-card]:nth-last-child(2)'
      const lowerSelector = '[data-terminal-card]:last-child'
      const upper = page.locator(upperSelector)
      const lower = page.locator(lowerSelector)
      await expect(upper.locator('.xterm-rows')).toContainText('BROWSER-CHALLENGE ready')
      await expect(lower.locator('.xterm-rows')).toContainText('BROWSER-CHALLENGE ready')

      const toast = page.locator(copyToastSelector)
      const failure = toast.filter({ hasText: copyFailureHint })
      const success = toast.filter({ hasText: copySuccessHint })
      await lower.locator('.xterm-screen').scrollIntoViewIfNeeded()
      await selectTerminalColumns(page, lowerSelector, 0, 17)
      await setDocumentExecCommandResult(page, 'false')
      await page.keyboard.press('Control+c')
      await expect(failure.getByRole('alert')).toHaveText(copyFailureHint)
      await page.evaluate(() => Reflect.deleteProperty(document, 'execCommand'))

      await upper.locator('.xterm-screen').scrollIntoViewIfNeeded()
      await selectTerminalColumns(page, upperSelector, 0, 17)
      await page.keyboard.press('Control+c')
      await expect(success.getByRole('alert')).toHaveText(copySuccessHint)
      await expect(upper.locator('.xterm-helper-textarea')).toBeFocused()
      await waitForToastMotionToSettle(page)
      const toasts = await toast.evaluateAll((elements) => elements.map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          rect: rect.toJSON(),
          classes: element.className,
          hitOwnGate: document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === element.parentElement,
        }
      }))
      expect(toasts).toHaveLength(2)
      const [a, b] = toasts
      expect(a.rect.bottom <= b.rect.top || b.rect.bottom <= a.rect.top).toBe(true)
      for (const item of toasts) {
        expect(item.rect.left).toBeGreaterThanOrEqual(0)
        expect(item.rect.right).toBeLessThanOrEqual(320)
        expect(item.rect.top).toBeGreaterThanOrEqual(0)
        expect(item.rect.bottom).toBeLessThanOrEqual(844)
        expect(item.hitOwnGate).toBe(true)
      }
      const stack = page.locator(copyContainerSelector)
      await expect(stack).toHaveCount(1)
      await expect(page.locator('body > [data-terminal-copy-toast-container]')).toContainText(copySuccessHint)
      const stackRect = await stack.boundingBox()
      const stackClasses = await stack.getAttribute('class')
      const stackCount = await stack.count()
      const failureBeforeClear = (await failure.boundingBox())!.y

      await clearTerminalSelection(page, upperSelector)
      await expect(success).toHaveCount(0)
      await expect(failure.getByRole('alert')).toHaveText(copyFailureHint)
      const failureAfterClear = await failure.evaluate((element) => ({
        top: element.getBoundingClientRect().top,
        animations: element.parentElement!.getAnimations({ subtree: true }).length,
      }))
      expect(failureAfterClear.top).toBeGreaterThan(failureBeforeClear)
      expect(failureAfterClear.animations).toBe(0)
      const toastCountAfterUpperClear = await toast.count()
      await page.getByRole('button', { name: 'Web Endpoint 1' }).click()
      await expect(toast).toHaveCount(0)
      await expect(stack).toHaveCount(0)
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
      expect(outbound).toEqual([])
      expect(clipboardReads).toBe(0)

      const evidence = {
        viewport: page.viewportSize(),
        stackCount,
        stackClasses,
        stackRect,
        toasts,
        failureBeforeClear,
        failureAfterClear,
        toastCountAfterUpperClear,
        stackCountAfterLowerUnmount: await stack.count(),
        outbound,
        clipboardReads,
      }
      await testInfo.attach('terminal-copy-concurrent-evidence.json', {
        body: Buffer.from(JSON.stringify(evidence, null, 2)),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-concurrent-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await Promise.all(fixtures.map((fixture) => fixture.stop()))
    }
  })

  test('a settled sibling stays readable and keeps its deadline when a new toast enters (#172)', async ({ page }, testInfo) => {
    const fixtures = await Promise.all([startFixture(), startFixture()])
    try {
      await mockPracticeTerminalGraphQL(page, ...fixtures.map((fixture) => fixture.url))
      await page.setViewportSize({ width: 1024, height: 950 })
      const outbound: Array<string | Buffer> = []
      page.on('websocket', (socket) => socket.on('framesent', ({ payload }) => outbound.push(payload)))
      await page.goto('/practice/classical/affine')
      await instrumentClipboardReads(page)
      await page.getByRole('button', { name: 'Web Endpoint 0' }).click()
      await page.getByRole('button', { name: 'Web Endpoint 1' }).click()
      const first = '[data-terminal-card]:nth-last-child(2)'
      const second = '[data-terminal-card]:last-child'
      const toast = page.locator(copyToastSelector)
      const a = toast.filter({ hasText: copySuccessHint })
      const b = toast.filter({ hasText: copyFailureHint })
      for (const selector of [first, second]) {
        // xterm pauses rendering for offscreen screens; bring each card into view before reading rows.
        await page.locator(`${selector} .xterm-screen`).scrollIntoViewIfNeeded()
        await expect(page.locator(`${selector} .xterm-rows`)).toContainText('BROWSER-CHALLENGE ready')
      }
      await watchToastMotion(page)
      await page.locator(`${first} .xterm-screen`).scrollIntoViewIfNeeded()
      await selectTerminalColumns(page, first, 0, 17)
      await page.keyboard.press('Control+c')
      await expect(a).toHaveCount(1)
      await waitForToastMotionToSettle(page)
      await page.locator(`${second} .xterm-screen`).scrollIntoViewIfNeeded()
      await selectTerminalColumns(page, second, 0, 17)
      await setDocumentExecCommandResult(page, 'false')
      await page.evaluate(({ toastSelector, successText, failureText }) => {
        const frames: NonNullable<Window['__terminalStackFrames']> = []
        window.__terminalStackFrames = frames
        const observer = new MutationObserver(() => {
          const toasts = [...document.querySelectorAll(toastSelector)]
          const older = toasts.find((element) => element.textContent === successText)
          const newer = toasts.find((element) => element.textContent === failureText)
          if (!older || !newer || toasts.length !== 2) {
            return
          }
          observer.disconnect()
          const olderGate = older.parentElement!
          const newerGate = newer.parentElement!
          const range = document.createRange()
          range.selectNodeContents(older.querySelector('[role="alert"]')!)
          const measure = () => {
            const age = newerGate.getAnimations()[0]?.currentTime
            const text = range.getBoundingClientRect()
            const gate = newerGate.getBoundingClientRect()
            const center = document.elementFromPoint(text.x + text.width / 2, text.y + text.height / 2)
            frames.push({
              age: typeof age === 'number' ? age : null,
              olderText: [text.left, text.top, text.right, text.bottom],
              newerGate: [gate.left, gate.top, gate.right, gate.bottom],
              olderCenterHitsOwnGate: center === olderGate,
              newerOverlapsOlderText: gate.left < text.right && gate.right > text.left && gate.top < text.bottom && gate.bottom > text.top,
              olderAnimations: olderGate.getAnimations().length,
            })
            if (frames.length < 5) {
              requestAnimationFrame(measure)
            }
          }
          measure()
        })
        observer.observe(document.body, { childList: true, subtree: true })
      }, { toastSelector: copyToastSelector, successText: copySuccessHint, failureText: copyFailureHint })
      await page.keyboard.press('Control+c')
      await expect(b).toHaveCount(1)
      await page.waitForFunction(() => window.__terminalStackFrames?.length === 5)
      const frames = await page.evaluate(() => window.__terminalStackFrames!)
      expect(frames[0].age).toBe(0)
      expect(frames.filter(({ age }) => age !== null && age > 0 && age < 100).length).toBeGreaterThanOrEqual(2)
      for (const frame of frames) {
        expect(frame, JSON.stringify(frame)).toMatchObject({
          olderCenterHitsOwnGate: true, newerOverlapsOlderText: false, olderAnimations: 0,
        })
      }
      const aDuringB = await a.evaluate((element) => {
        const gate = element.parentElement!
        return { animations: gate.getAnimations({ subtree: true }).length, transform: getComputedStyle(gate).transform }
      })
      expect(aDuringB).toEqual({ animations: 0, transform: 'none' })
      const arrivals = await page.evaluate(() => window.__terminalToastMotion!)
      expect(arrivals).toHaveLength(2)
      expectToastEntrance(arrivals[0], copySuccessHint)
      expectToastEntrance(arrivals[1], copyFailureHint)
      expect(arrivals[1].mountedAt - arrivals[0].mountedAt).toBeGreaterThanOrEqual(280)
      await waitForToastMotionToSettle(page)
      const aRect = (await a.boundingBox())!
      const bRect = (await b.boundingBox())!
      expect(aRect.y + aRect.height).toBeLessThanOrEqual(bRect.y)
      await page.waitForFunction(({ selector, text }) =>
        !Array.from(document.querySelectorAll(selector)).some((element) => element.textContent === text),
      { selector: copyToastSelector, text: copySuccessHint }, { timeout: 2200 })
      const bAfterRemoval = await b.evaluate((element) => {
        const gate = element.parentElement!
        return {
          top: element.getBoundingClientRect().top,
          animations: gate.getAnimations({ subtree: true }).length,
          transform: getComputedStyle(gate).transform,
        }
      })
      expect(bAfterRemoval).toEqual({ top: bRect.y, animations: 0, transform: 'none' })
      const [success, failure] = await page.evaluate(() => window.__terminalToastMotion!)
      const aLifetimeMs = success.removedAt! - success.mountedAt
      expect(aLifetimeMs).toBeGreaterThanOrEqual(1950)
      expect(aLifetimeMs).toBeLessThan(2200)
      expect(failure.removedAt).toBeUndefined()
      const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads)
      expect(clipboardReads).toBe(0)
      expect(outbound).toEqual([])
      const evidence = { frames, aDuringB, aLifetimeMs, aRect, bRect, bAfterRemoval, success, failure, clipboardReads, outbound }
      await testInfo.attach('g172-shared-stack-motion.json', { body: JSON.stringify(evidence), contentType: 'application/json' })
      console.log(`[#172 shared stack motion] ${JSON.stringify(evidence)}`)
    } finally {
      await Promise.all(fixtures.map((fixture) => fixture.stop()))
    }
  })

  test('keeps Blueprint copy toasts passive and readable in a narrow viewport in both themes', async ({
    page,
  }, testInfo) => {
    const fixture = await startFixture()
    try {
      await mockPracticeTerminalGraphQL(page, fixture.url)
      await page.setViewportSize({ width: 320, height: 844 })
      await page.goto('/practice/classical/affine')
      const outbound: Array<string | Buffer> = []
      page.on('websocket', (socket) => {
        socket.on('framesent', ({ payload }) => outbound.push(payload))
      })
      const evidence: Array<Record<string, unknown>> = []
      const toast = page.locator(copyToastSelector)
      const message = toast.locator(copyMessageSelector)
      const container = page.locator(copyContainerSelector)
      const card = page.locator('[data-terminal-card]')
      const terminal = card.locator('[data-terminal-container]')
      const selection = terminal.locator('.xterm-selection')
      const focusClass = () => page.evaluate(() => document.activeElement?.className ?? '')

      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((value) => localStorage.setItem('cryptography-learning-theme', value), theme)
        await page.reload()
        await expect(page.locator('body')).toHaveClass(theme === 'dark' ? /bp6-dark/ : /^(?!.*bp6-dark)/)
        await page.getByRole('button', { name: 'Web Endpoint 0' }).click()
        await expect(card.locator('.xterm-rows')).toContainText('BROWSER-CHALLENGE ready')
        await instrumentClipboardReads(page)
        await expect(toast).toHaveCount(0)
        await expect(container).toHaveCount(0)

        for (const state of ['success', 'failure'] as const) {
          const success = state === 'success'
          if (!success) {
            await setDocumentExecCommandResult(page, 'false')
          }
          await selectTerminalColumns(page, '[data-terminal-card]', 0, 17)
          const terminalBefore = await terminal.boundingBox()
          const selectionBefore = await selection.innerHTML()
          const outboundBefore = outbound.length
          const copyStartedAt = Date.now()
          await page.keyboard.press('Control+c')
          await expect(message).toBeVisible()
          await expect(message).toHaveText(success ? copySuccessHint : copyFailureHint)
          await expect(message).toHaveAttribute('role', 'alert')
          await expect(toast).toHaveClass(success ? /\bbp6-intent-success\b/ : /\bbp6-intent-danger\b/)
          const focusAfterCopy = await focusClass()
          const terminalAfter = await terminal.boundingBox()
          await waitForToastMotionToSettle(page)
          const geometry = await toast.evaluate((element) => {
            const gate = element.parentElement!
            const overlay = gate.parentElement!
            const alert = element.querySelector('[role="alert"]')!
            const toastRect = element.getBoundingClientRect()
            const overlayStyle = getComputedStyle(overlay)
            const toastStyle = getComputedStyle(element)
            const x = toastRect.left + toastRect.width / 2
            const y = toastRect.top + toastRect.height / 2
            return {
              toastClasses: element.className,
              containerClasses: overlay.className,
              messageText: alert.textContent,
              messageRole: alert.getAttribute('role'),
              toastRect: toastRect.toJSON(),
              containerRect: overlay.getBoundingClientRect().toJSON(),
              position: overlayStyle.position,
              tabIndex: element.tabIndex,
              toastPointerEvents: toastStyle.pointerEvents,
              containerPointerEvents: overlayStyle.pointerEvents,
              gateReceivesPointer: document.elementFromPoint(x, y) === gate,
              interactiveDescendants: element.querySelectorAll('button, a[href], input, select, textarea, [tabindex], [contenteditable]').length,
              documentWidth: document.documentElement.scrollWidth,
              messageColor: getComputedStyle(alert).color,
              toastBackground: toastStyle.backgroundColor,
              pointer: { x, y },
            }
          })
          expect(geometry.containerClasses.split(' ')).toEqual(expect.arrayContaining([
            'bp6-toast-container', 'bp6-toast-container-bottom', 'bp6-toast-container-in-portal',
          ]))
          expect(geometry.position).toBe('fixed')
          expect(geometry.containerRect.left).toBeGreaterThanOrEqual(0)
          expect(geometry.containerRect.right).toBeLessThanOrEqual(320)
          expect(geometry.containerRect.top).toBeGreaterThanOrEqual(0)
          expect(geometry.containerRect.bottom).toBe(844)
          expect(geometry.toastRect.left).toBeGreaterThanOrEqual(0)
          expect(geometry.toastRect.right).toBeLessThanOrEqual(320)
          expect(geometry.pointer.x).toBeCloseTo(160, 0)
          expect(geometry.documentWidth).toBeLessThanOrEqual(320)
          expect(terminalBefore).not.toBeNull()
          expect(terminalAfter).toEqual(terminalBefore)
          const contrast = contrastRatio(geometry.messageColor, geometry.toastBackground)
          expect(contrast).toBeGreaterThanOrEqual(4.5)
          expect(geometry.tabIndex).toBe(-1)
          expect(geometry.interactiveDescendants).toBe(0)
          expect(geometry.toastPointerEvents).toBe('none')
          expect(geometry.containerPointerEvents).toBe('none')
          expect(geometry.gateReceivesPointer).toBe(true)
          const { x, y } = geometry.pointer
          await page.mouse.move(x, y)
          const focusAfterHover = await focusClass()
          await page.mouse.click(x, y)
          const focusAfterClick = await focusClass()
          const selectionAfter = await selection.innerHTML()
          expect(focusAfterCopy).toContain('xterm-helper-textarea')
          expect(focusAfterHover).toBe(focusAfterCopy)
          expect(focusAfterClick).toBe(focusAfterCopy)
          expect(selectionAfter).toBe(selectionBefore)
          await expect(toast).toBeVisible()

          let retryObservedMs: number | undefined
          let autoDismissObservedMs: number | undefined
          if (success) {
            // Keep the pointer over the gate throughout the retry and dismissal.
            await page.waitForTimeout(Math.max(0, 1000 - (Date.now() - copyStartedAt)))
            await setDocumentExecCommandResult(page, 'undefined')
            retryObservedMs = Date.now() - copyStartedAt
            await page.keyboard.press('Control+c')
            await expect(message).toHaveText(copySuccessHint)
            await page.waitForFunction((selector) => !document.querySelector(selector), copyToastSelector, { timeout: 4000 })
            autoDismissObservedMs = Date.now() - copyStartedAt
            expect(autoDismissObservedMs).toBeGreaterThanOrEqual(1500)
            expect(autoDismissObservedMs).toBeLessThan(retryObservedMs + 1750)
            expect(autoDismissObservedMs).toBeLessThan(4000)
          }

          const outboundWithSelection = outbound.slice(outboundBefore)
          const clipboardReads = await page.evaluate(() => window.__terminalCopyClipboardReads ?? 0)
          expect(outboundWithSelection).toEqual([])
          expect(clipboardReads).toBe(0)
          await clearTerminalSelection(page, '[data-terminal-card]')
          await expect(toast).toHaveCount(0)
          await expect(container).toHaveCount(0)
          evidence.push({
            state,
            theme,
            locale: 'en-US',
            copy: success ? 'native success, then controlled undefined retry while hovering' : 'controlled false',
            viewport: page.viewportSize(),
            ...geometry,
            terminalBefore,
            terminalAfter,
            contrastRatio: contrast,
            focusAfterCopy,
            focusAfterHover,
            focusAfterClick,
            selectionUnchangedAfterClick: selectionAfter === selectionBefore,
            outboundWithSelection,
            clipboardReads,
            retryObservedMs,
            autoDismissObservedMs,
          })
        }
      }
      const record = JSON.stringify(evidence, null, 2)
      await testInfo.attach('terminal-copy-toast-evidence.json', {
        body: Buffer.from(record),
        contentType: 'application/json',
      })
      console.log(`[#172 terminal-copy-toast-evidence] ${JSON.stringify(evidence)}`)
    } finally {
      await fixture.stop()
    }
  })
})
