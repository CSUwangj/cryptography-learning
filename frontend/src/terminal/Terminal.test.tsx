import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Handler = ((ev: Event) => void) | null

const {
  terminalInstances,
  fitAddons,
  attachAddons,
  customKeyHandlers,
  dataHandlers,
  dataSubscriptions,
  MockTerminal,
  MockFitAddon,
  MockAttachAddon,
} = vi.hoisted(() => {
  type MockTerminalBuffer = {
    active: {
      type: 'normal' | 'alternate'
      baseY: number
      cursorY: number
      readonly length: number
      getLine: (index: number) => { translateToString: (trimRight?: boolean) => string } | undefined
    }
  }
  type MockSelectionPosition = {
    start: { x: number, y: number }
    end: { x: number, y: number }
  }
  const customKeyHandlers: Array<(event: KeyboardEvent) => boolean> = []
  const dataHandlers: Array<(data: string) => void> = []
  const dataSubscriptions: Array<{ dispose: ReturnType<typeof vi.fn> }> = []
  const terminalInstances: MockTerminal[] = []
  const fitAddons: Array<{ fit: ReturnType<typeof vi.fn>, dispose: ReturnType<typeof vi.fn> }> = []
  const attachAddons: Array<{ socket: unknown, dispose: ReturnType<typeof vi.fn> }> = []

  class MockMarker {
    isDisposed = false

    constructor(public line: number) {}

    dispose() {
      this.isDisposed = true
      this.line = -1
    }
  }

  class MockTerminal {
    options = { disableStdin: false }
    cols = 80
    rows = 24
    bufferLines = { lines: [] as string[] }
    buffer: MockTerminalBuffer
    selectionText = ''
    selectionPosition: MockSelectionPosition | undefined
    selectionHandlers: Array<() => void> = []
    setSelection = (text: string, position?: MockSelectionPosition) => {
      this.selectionText = text
      this.selectionPosition = text.length > 0
        ? (position ?? { start: { x: 0, y: 0 }, end: { x: text.length, y: 0 } })
        : undefined
      for (const handler of this.selectionHandlers) {
        handler()
      }
    }
    hasSelection = vi.fn(() => this.selectionText.length > 0)
    getSelection = vi.fn(() => this.selectionText)
    getSelectionPosition = vi.fn(() => this.selectionPosition)
    markers: MockMarker[] = []
    registerMarker = vi.fn((offset = 0) => {
      const { baseY, cursorY } = this.buffer.active
      const marker = new MockMarker(baseY + cursorY + offset)
      this.markers.push(marker)
      return marker
    })
    clearSelection = vi.fn(() => {
      this.setSelection('')
    })
    setBuffer = (lines: string[]) => {
      this.bufferLines.lines = [...lines]
    }
    write = vi.fn()
    writeln = vi.fn()
    element = document.createElement('div')
    textarea = document.createElement('textarea')
    copyWrite = true
    open = vi.fn((container: HTMLElement) => {
      this.element.className = 'xterm'
      this.element.append(this.textarea)
      this.element.addEventListener('copy', (event) => {
        if (this.hasSelection() && this.copyWrite) {
          event.clipboardData?.setData('text/plain', this.getSelection())
          event.preventDefault()
        }
      })
      container.append(this.element)
    })
    focus = vi.fn(() => this.textarea.focus())
    dispose = vi.fn(() => this.element.remove())
    loadAddon = vi.fn()
    attachCustomKeyEventHandler = vi.fn((handler: (event: KeyboardEvent) => boolean) => {
      customKeyHandlers.push(handler)
    })
    onData = vi.fn((handler: (data: string) => void) => {
      dataHandlers.push(handler)
      const subscription = { dispose: vi.fn() }
      dataSubscriptions.push(subscription)
      return subscription
    })
    onKey = vi.fn(() => ({ dispose: vi.fn() }))
    resizeHandlers: Array<(event: { cols: number, rows: number }) => void> = []
    onResize = vi.fn((handler: (event: { cols: number, rows: number }) => void) => {
      this.resizeHandlers.push(handler)
      return {
        dispose: vi.fn(() => {
          this.resizeHandlers = this.resizeHandlers.filter((entry) => entry !== handler)
        }),
      }
    })
    resizeWidth = (cols: number) => {
      this.cols = cols
      for (const handler of this.resizeHandlers) {
        handler({ cols, rows: this.rows })
      }
    }
    onSelectionChange = vi.fn((handler: () => void) => {
      this.selectionHandlers.push(handler)
      return {
        dispose: vi.fn(() => {
          this.selectionHandlers = this.selectionHandlers.filter((entry) => entry !== handler)
        }),
      }
    })
    writeParsedHandlers: Array<() => void> = []
    onWriteParsed = vi.fn((handler: () => void) => {
      this.writeParsedHandlers.push(handler)
      return {
        dispose: vi.fn(() => {
          this.writeParsedHandlers = this.writeParsedHandlers.filter((entry) => entry !== handler)
        }),
      }
    })
    emitWriteParsed = () => {
      for (const handler of this.writeParsedHandlers) {
        handler()
      }
    }

    constructor() {
      const bufferLines = this.bufferLines
      this.buffer = {
        active: {
          type: 'normal',
          baseY: 0,
          cursorY: 0,
          get length() {
            return bufferLines.lines.length
          },
          getLine: (index: number) => {
            const line = bufferLines.lines[index]
            if (line === undefined) {
              return undefined
            }
            return {
              translateToString: (trimRight = false) =>
                trimRight ? line.replace(/\s+$/u, '') : line,
            }
          },
        },
      }
      terminalInstances.push(this)
    }
  }

  class MockFitAddon {
    fit = vi.fn(() => {
      const term = terminalInstances[terminalInstances.length - 1]
      if (term) {
        term.cols = 100
        term.rows = 40
      }
    })
    dispose = vi.fn()
    proposeDimensions = vi.fn(() => ({ cols: 100, rows: 40 }))
  }

  class MockAttachAddon {
    dispose = vi.fn()
    constructor(public socket: unknown) {
      attachAddons.push(this)
    }
  }

  return {
    terminalInstances,
    fitAddons,
    attachAddons,
    customKeyHandlers,
    dataHandlers,
    dataSubscriptions,
    MockTerminal,
    MockFitAddon,
    MockAttachAddon,
  }
})

vi.mock('@xterm/xterm', () => ({
  Terminal: MockTerminal,
}))

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: MockFitAddon,
}))

vi.mock('@xterm/addon-attach', () => ({
  AttachAddon: MockAttachAddon,
}))

vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

class MockWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: MockWebSocket[] = []

  readyState = MockWebSocket.CONNECTING
  binaryType = 'blob'
  send = vi.fn()
  onopen: Handler = null
  onclose: Handler = null
  onerror: Handler = null
  onmessage: Handler = null
  close = vi.fn(() => {
    if (this.readyState === MockWebSocket.CLOSED) {
      return
    }
    this.readyState = MockWebSocket.CLOSED
    this.onclose?.(new CloseEvent('close'))
  })

  constructor(public url: string) {
    MockWebSocket.instances.push(this)
  }

  open() {
    this.readyState = MockWebSocket.OPEN
    this.onopen?.(new Event('open'))
  }

  disconnect() {
    this.readyState = MockWebSocket.CLOSED
    this.onclose?.(new CloseEvent('close'))
  }
}

class MockResizeObserver {
  static instances: MockResizeObserver[] = []
  observe = vi.fn()
  disconnect = vi.fn()
  unobserve = vi.fn()
  constructor(public callback: ResizeObserverCallback) {
    MockResizeObserver.instances.push(this)
  }
}

const packageJson = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json'), 'utf8'),
) as { dependencies: Record<string, string> }
const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand')
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')

const setExecCommand = (value: (() => boolean | undefined) | undefined) => {
  if (value === undefined) {
    Reflect.deleteProperty(document, 'execCommand')
  } else {
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value,
    })
  }
}

const keyboardEventWithKeyCode = (
  init: KeyboardEventInit,
  keyCode: number,
): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', init)
  Object.defineProperty(event, 'keyCode', { value: keyCode })
  return event
}

const copyToastText = () => screen.queryByRole('alert')?.textContent ?? ''

const copySuccessHint = 'Copied the selected text.'
const copyFailureHint = 'Could not copy the selected text. Copy it manually from the terminal.'
const copyOutcomes = [[true, copySuccessHint], [false, copyFailureHint]] as const
const retainedText = 'KEEP-FIRST\nKEEP-SECOND'

const pressCopyShortcut = (handlerIndex = 0) => {
  const event = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true })
  act(() => {
    customKeyHandlers[handlerIndex](event)
  })
  return event
}

function dispatchNativeCopy(
  term: InstanceType<typeof MockTerminal>,
  {
    seed = '',
    missing = false,
    invalid = false,
    readOnly = false,
    freshTypes = false,
    setDataError,
    onEvent,
  }: {
    seed?: string
    missing?: boolean
    invalid?: boolean
    readOnly?: boolean
    freshTypes?: boolean
    setDataError?: DOMException
    onEvent?: (event: Event) => void
  } = {},
) {
  let text = seed
  let types: readonly string[] = Object.freeze(seed ? ['text/plain'] : [])
  const clipboardData = {
    get types(): readonly string[] {
      return freshTypes ? Object.freeze(seed ? ['text/plain'] : []) : types
    },
    getData: () => text,
    setData: (type: string, value: string) => {
      if (setDataError) {
        throw setDataError
      }
      if (!readOnly) {
        text = invalid ? 'unexpected payload' : value
        types = Object.freeze([type])
      }
    },
  }
  const event = new Event('copy', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: missing ? null : clipboardData })
  term.textarea.dispatchEvent(event)
  onEvent?.(event)
  return text
}

const rebaseRetainedSelection = (term: InstanceType<typeof MockTerminal>) => {
  for (const marker of term.markers) {
    marker.line -= 1
  }
  term.selectionPosition = { start: { x: 0, y: 0 }, end: { x: 11, y: 1 } }
  act(() => term.emitWriteParsed())
}

const readBlobText = (blob: Blob): Promise<string> => {
  const { promise, resolve, reject } = Promise.withResolvers<string>()
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(reader.error)
  reader.readAsText(blob)
  return promise
}

const captureDownloads = (): Array<{ blob: Blob, filename: string }> => {
  const downloads: Array<{ blob: Blob, filename: string }> = []
  let pending: Blob | undefined
  vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
    pending = value as Blob
    return `blob:terminal-${downloads.length}`
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (!pending) {
      throw new Error('download click missing Blob')
    }
    downloads.push({ blob: pending, filename: this.download })
    pending = undefined
  })
  return downloads
}

import { Terminal } from './Terminal'
import i18n from '../app/i18n'

describe('Terminal module (#17)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en-US')
    MockWebSocket.instances = []
    MockResizeObserver.instances = []
    terminalInstances.length = 0
    fitAddons.length = 0
    attachAddons.length = 0
    customKeyHandlers.length = 0
    dataHandlers.length = 0
    dataSubscriptions.length = 0
    vi.stubGlobal('WebSocket', MockWebSocket)
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
    vi.stubGlobal('location', { ...window.location, protocol: 'http:' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    if (originalExecCommand) {
      Object.defineProperty(document, 'execCommand', originalExecCommand)
    } else {
      Reflect.deleteProperty(document, 'execCommand')
    }
    if (originalAnimate) {
      Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate)
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    }
  })

  it('depends on scoped @xterm packages instead of legacy xterm', () => {
    expect(packageJson.dependencies['@xterm/xterm']).toMatch(/^(\^|~)?6\./)
    expect(packageJson.dependencies['@xterm/addon-attach']).toBeDefined()
    expect(packageJson.dependencies['@xterm/addon-fit']).toBeDefined()
    expect(packageJson.dependencies.xterm).toBeUndefined()
    expect(packageJson.dependencies['xterm-addon-attach']).toBeUndefined()
    expect(packageJson.dependencies['xterm-addon-fit']).toBeUndefined()
  })

  it('derives a complete ws URL from host/port without hard-coding the scheme', async () => {
    vi.stubGlobal('location', { protocol: 'https:' })
    render(<Terminal host="challenge.example" port={9000} />)

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1)
    })
    expect(MockWebSocket.instances[0].url).toBe('wss://challenge.example:9000')
  })

  it('accepts a complete ws/wss URL as the connection endpoint', async () => {
    render(<Terminal url="wss://lab.example:9443/challenge" />)

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1)
    })
    expect(MockWebSocket.instances[0].url).toBe('wss://lab.example:9443/challenge')
  })

  it('attaches exactly one AttachAddon and never locally echoes input or mirrors socket messages', async () => {
    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1))

    act(() => {
      MockWebSocket.instances[0].open()
    })

    expect(attachAddons).toHaveLength(1)
    expect(attachAddons[0].socket).toBe(MockWebSocket.instances[0])
    expect(MockWebSocket.instances[0].onmessage).toBeNull()

    const term = terminalInstances[0]
    expect(term.onData).not.toHaveBeenCalled()
    expect(term.onKey).not.toHaveBeenCalled()
    expect(term.write).not.toHaveBeenCalled()
  })

  it('releases Ctrl+V and Cmd+V to native paste without reading the Async Clipboard API', async () => {
    const readText = vi.fn()
    vi.stubGlobal('navigator', {
      platform: navigator.platform,
      clipboard: { readText },
    })

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))

    const handler = customKeyHandlers[0]
    expect(
      handler(
        new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }),
      ),
    ).toBe(false)
    expect(
      handler(
        new KeyboardEvent('keydown', { key: 'v', metaKey: true }),
      ),
    ).toBe(false)
    expect(
      handler(
        new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, altKey: true }),
      ),
    ).toBe(true)
    expect(
      handler(
        new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
      ),
    ).toBe(true)
    expect(readText).not.toHaveBeenCalled()
  })

  it('copies the focused terminal selection with Ctrl+C without forwarding terminal input', async () => {
    const execCommand = vi.fn(() => true)
    setExecCommand(execCommand)
    const readText = vi.fn()
    const permissionQuery = vi.fn()
    vi.stubGlobal('navigator', {
      platform: navigator.platform,
      clipboard: { readText },
      permissions: { query: permissionQuery },
    })

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    terminalInstances[0].setSelection('selected terminal text')

    let handled: boolean | undefined
    act(() => {
      handled = customKeyHandlers[0](
        new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
      )
    })

    expect(handled).toBe(false)
    expect(execCommand).toHaveBeenCalledWith('copy')
    const hint = screen.getByRole('alert')
    expect(hint).toHaveTextContent('Copied the selected text.')
    expect(hint).toBeVisible()
    expect(readText).not.toHaveBeenCalled()
    expect(permissionQuery).not.toHaveBeenCalled()
    act(() => {
      terminalInstances[0].setSelection('')
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(['', 'previous payload', 'selected'])('shows native copy feedback after xterm writes over %j', (seed) => {
    setExecCommand(() => false)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.focus()
    term.setSelection('selected')
    pressCopyShortcut()
    const failure = screen.getByRole('alert')
    expect(failure).toHaveTextContent(copyFailureHint)

    act(() => expect(dispatchNativeCopy(term, { seed })).toBe('selected'))
    expect(screen.getByRole('alert')).toHaveTextContent(copySuccessHint)
    expect(failure).not.toBeInTheDocument()
    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
  })

  it('keeps the same failure for copied data without an attributable exact write or terminal focus', () => {
    setExecCommand(() => false)
    const { container } = render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.focus()
    term.setSelection('selected')
    pressCopyShortcut()
    const failure = screen.getByRole('alert')
    expect(failure).toHaveTextContent(copyFailureHint)

    term.copyWrite = false
    term.textarea.addEventListener('copy', (event) => event.preventDefault(), { once: true })
    act(() => expect(dispatchNativeCopy(term, { seed: 'selected' })).toBe('selected'))
    expect(screen.getByRole('alert')).toBe(failure)
    term.element.addEventListener('copy', (event) => {
      event.clipboardData!.setData('text/plain', 'selected')
      event.preventDefault()
    }, { once: true })
    act(() => expect(dispatchNativeCopy(term, { seed: 'unrelated text' })).toBe('selected'))
    expect(screen.getByRole('alert')).toBe(failure)

    term.copyWrite = true
    act(() => dispatchNativeCopy(term, { missing: true }))
    act(() => expect(dispatchNativeCopy(term, { invalid: true })).toBe('unexpected payload'))
    expect(screen.getByRole('alert')).toBe(failure)

    container.querySelector('button')!.focus()
    act(() => expect(dispatchNativeCopy(term)).toBe('selected'))
    expect(screen.getByRole('alert')).toBe(failure)
    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
  })

  it('keeps the same failure when xterm cannot overwrite a matching read-only payload', () => {
    setExecCommand(() => false)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.focus()
    term.setSelection('selected')
    pressCopyShortcut()
    const failure = screen.getByRole('alert')
    expect(failure).toHaveTextContent(copyFailureHint)

    act(() => expect(dispatchNativeCopy(term, { seed: 'selected', readOnly: true })).toBe('selected'))
    expect(screen.getAllByRole('alert')).toEqual([failure])
    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
  })

  it('shows native copy feedback for matching writable payloads with fresh types arrays', () => {
    setExecCommand(() => false)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.focus()
    term.setSelection('selected')
    pressCopyShortcut()
    const failure = screen.getByRole('alert')
    expect(failure).toHaveTextContent(copyFailureHint)

    act(() => expect(dispatchNativeCopy(term, {
      seed: 'selected', freshTypes: true,
    })).toBe('selected'))
    expect(screen.getByRole('alert')).toHaveTextContent(copySuccessHint)
    expect(failure).not.toBeInTheDocument()
    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
  })

  it('keeps the same failure when matching read-only payloads have fresh types arrays', () => {
    setExecCommand(() => false)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.focus()
    term.setSelection('selected')
    pressCopyShortcut()
    const failure = screen.getByRole('alert')
    expect(failure).toHaveTextContent(copyFailureHint)

    act(() => expect(dispatchNativeCopy(term, {
      seed: 'selected', readOnly: true, freshTypes: true,
    })).toBe('selected'))
    expect(screen.getAllByRole('alert')).toEqual([failure])
    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'keeps the same failure and cancels copy when a matching read-only payload rejects setData (fresh types: %s)',
    (freshTypes) => {
      setExecCommand(() => false)
      render(<Terminal host="127.0.0.1" port={19020} />)
      const term = terminalInstances[0]
      term.focus()
      term.setSelection('selected')
      pressCopyShortcut()
      const failure = screen.getByRole('alert')
      expect(failure).toHaveTextContent(copyFailureHint)

      let defaultPrevented: boolean | undefined
      act(() => expect(dispatchNativeCopy(term, {
        seed: 'selected',
        readOnly: true,
        freshTypes,
        setDataError: new DOMException('Modifications are not allowed for this document', 'NoModificationAllowedError'),
        onEvent: (event) => { defaultPrevented = event.defaultPrevented },
      })).toBe('selected'))
      expect(defaultPrevented).toBe(true)
      expect(screen.getAllByRole('alert')).toEqual([failure])
      expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
    },
  )

  it('uses only the keyboard result even when the command writes to a copy event', () => {
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.focus()
    term.setSelection('selected')
    const payloads: string[] = []
    const command = vi.fn((): boolean | undefined => false)
    setExecCommand(() => {
      payloads.push(dispatchNativeCopy(term))
      return command()
    })
    expect(pressCopyShortcut().defaultPrevented).toBe(true)
    const failure = screen.getByRole('alert')
    expect(failure).toHaveTextContent(copyFailureHint)
    command.mockReturnValue(undefined)
    expect(pressCopyShortcut().defaultPrevented).toBe(false)
    expect(screen.getAllByRole('alert')).toEqual([failure])
    expect(payloads).toEqual(['selected', 'selected'])
    expect(term.getSelection()).toBe('selected')
    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
  })

  it.each([
    ['Linux x86_64', 0, false],
    ['MacIntel', 0, true],
    ['MacIntel', 5, false], // iPadOS desktop mode reports MacIntel.
  ] as const)('handles Ctrl+Insert on %s with %i touch points and Cmd+C only on macOS', (platform, maxTouchPoints, mac) => {
    vi.stubGlobal('navigator', { platform, maxTouchPoints })
    const command = vi.fn(() => false)
    setExecCommand(command)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    const ctrlInsert = { key: 'Insert', ctrlKey: true }
    const metaC = { key: 'c', metaKey: true }
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { ...init, cancelable: true })
      act(() => customKeyHandlers[0](event))
      return event.defaultPrevented
    }

    term.setSelection('selected')
    expect(press(ctrlInsert)).toBe(true)
    const insertFailure = screen.getByRole('alert')
    expect(insertFailure).toHaveTextContent(copyFailureHint)
    expect(term.getSelection()).toBe('selected')
    expect(command).toHaveBeenCalledExactlyOnceWith('copy')
    command.mockClear()
    expect(press(metaC)).toBe(mac)
    if (mac) {
      expect(command).toHaveBeenCalledExactlyOnceWith('copy')
      expect(screen.getByRole('alert')).not.toBe(insertFailure)
      expect(screen.getByRole('alert')).toHaveTextContent(copyFailureHint)
    } else {
      expect(command).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toBe(insertFailure)
    }
    expect(term.getSelection()).toBe('selected')
    command.mockClear()
    act(() => term.setSelection(''))
    for (const hasSelection of [false, true]) {
      term.hasSelection.mockReturnValue(hasSelection)
      expect(press(ctrlInsert)).toBe(true)
      expect(press(metaC)).toBe(mac)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    }
    expect(command).not.toHaveBeenCalled()
    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
  })

  it('mounts a passive Blueprint copy toast only while feedback exists', () => {
    const execCommand = vi.fn((): boolean | undefined => true)
    setExecCommand(execCommand)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const containerClasses = [
      'bp6-toast-container',
      'bp6-toast-container-bottom',
      'bp6-toast-container-in-portal',
    ]
    const toastContainer = () => document.querySelector('.bp6-toast-container')
    expect(toastContainer()).toBeNull()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    const download = screen.getByRole('button')
    download.focus()
    terminalInstances[0].setSelection('selected terminal text')
    vi.useFakeTimers()
    pressCopyShortcut()
    const message = screen.getByRole('alert')
    const toast = message.closest('.bp6-toast')
    expect(message).toHaveClass('bp6-toast-message')
    expect(message).toHaveTextContent(copySuccessHint)
    expect(toastContainer()).toHaveClass(...containerClasses)
    expect(toast).toHaveClass('bp6-intent-success')
    expect(toast).toHaveAttribute('tabindex', '-1')
    expect(toast?.querySelector('button, a[href], input, [tabindex]')).toBeNull()
    expect(download).toHaveFocus()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    act(() => vi.advanceTimersByTime(1000))
    execCommand.mockReturnValue(undefined)
    expect(pressCopyShortcut().defaultPrevented).toBe(false)
    act(() => vi.advanceTimersByTime(999))
    expect(screen.getByRole('alert')).toBe(message)
    act(() => vi.advanceTimersByTime(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(toastContainer()).toBeNull()

    execCommand.mockReturnValue(false)
    pressCopyShortcut()
    const failure = screen.getByRole('alert')
    expect(failure).toHaveTextContent(copyFailureHint)
    expect(failure.closest('.bp6-toast')).toHaveClass('bp6-intent-danger')
    execCommand.mockReturnValue(undefined)
    expect(pressCopyShortcut().defaultPrevented).toBe(false)
    act(() => vi.advanceTimersByTime(5000))
    expect(screen.getByRole('alert')).toBe(failure)
    act(() => terminalInstances[0].clearSelection())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(toastContainer()).toBeNull()
  })

  it('shares one copy toast stack across Strict Mode terminals and releases it after the last toast', () => {
    const copy = vi.fn(() => false)
    setExecCommand(copy)
    render(<React.StrictMode><Terminal host="127.0.0.1" port={19020} /></React.StrictMode>)
    const upper = terminalInstances.at(-1)!
    const upperHandler = customKeyHandlers.length - 1
    const lowerView = render(<React.StrictMode><Terminal host="127.0.0.1" port={19021} /></React.StrictMode>)
    const lower = terminalInstances.at(-1)!
    const lowerHandler = customKeyHandlers.length - 1

    lower.setSelection('lower selection')
    pressCopyShortcut(lowerHandler)
    const failure = screen.getByRole('alert')
    copy.mockReturnValue(true)
    upper.setSelection('upper selection')
    pressCopyShortcut(upperHandler)
    const success = screen.getByText(copySuccessHint)
    expect(failure).toHaveTextContent(copyFailureHint)
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    const stacks = document.querySelectorAll('.bp6-toast-container')
    expect(stacks).toHaveLength(1)
    const stack = stacks[0]
    expect(stack.parentElement).toBe(document.body)
    expect(stack).toContainElement(failure)
    expect(stack).toContainElement(success)

    lowerView.unmount()
    expect(failure).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toBe(success)
    expect(stack).toContainElement(success)
    expect(lower.markers[0]?.isDisposed).toBe(true)
    expect(upper.markers[0]?.isDisposed).toBe(false)

    act(() => upper.clearSelection())
    expect(success).not.toBeInTheDocument()
    expect(stack).not.toBeInTheDocument()
    expect(upper.markers[0]?.isDisposed).toBe(true)
  })

  it.each(copyOutcomes)('keeps the %s copy hint and its deadline after reselecting intact rebased rows', (result, hint) => {
    const execCommand = vi.fn((): boolean | undefined => result)
    setExecCommand(execCommand)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.buffer.active.baseY = 2
    term.buffer.active.cursorY = 4
    term.setSelection(retainedText, { start: { x: 0, y: 1 }, end: { x: 11, y: 2 } })
    vi.useFakeTimers()

    pressCopyShortcut()
    expect(copyToastText()).toBe(hint)
    const message = screen.getByRole('alert')
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    rebaseRetainedSelection(term)
    expect(copyToastText()).toBe(hint)
    act(() => term.setSelection(retainedText, term.selectionPosition))
    expect(screen.queryByRole('alert')).toBe(message)

    execCommand.mockReturnValue(undefined)
    term.getSelection.mockClear()
    term.getSelectionPosition.mockClear()
    term.registerMarker.mockClear()
    expect(pressCopyShortcut().defaultPrevented).toBe(false)
    expect(screen.getByRole('alert')).toBe(message)
    expect(term.getSelectionPosition).not.toHaveBeenCalled()
    expect(term.registerMarker).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(999)
    })
    expect(copyToastText()).toBe(hint)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    if (result) {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    } else {
      act(() => {
        vi.advanceTimersByTime(500)
      })
      expect(copyToastText()).toBe(hint)
      act(() => term.clearSelection())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    }
    expect(term.markers.every((marker) => marker.isDisposed)).toBe(true)
    term.getSelection.mockClear()
    term.getSelectionPosition.mockClear()
    act(() => term.emitWriteParsed())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(term.getSelection).not.toHaveBeenCalled()
    expect(term.getSelectionPosition).not.toHaveBeenCalled()
    expect(term.registerMarker).not.toHaveBeenCalled()
  })

  it.each(copyOutcomes)('clears the %s copy hint when a rebased selection loses its first row', (result, hint) => {
    const execCommand = vi.fn(() => result)
    setExecCommand(execCommand)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.setSelection(retainedText, { start: { x: 0, y: 1 }, end: { x: 11, y: 2 } })
    vi.useFakeTimers()

    pressCopyShortcut()
    expect(copyToastText()).toBe(hint)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    rebaseRetainedSelection(term)
    expect(copyToastText()).toBe(hint)

    term.markers[0]?.dispose()
    if (term.markers[1]) {
      term.markers[1].line = 0
    }
    term.selectionText = 'KEEP-SECOND'
    term.selectionPosition = { start: { x: 0, y: 0 }, end: { x: 11, y: 0 } }
    act(() => term.emitWriteParsed())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(term.getSelection()).toBe('KEEP-SECOND')

    if (result) {
      execCommand.mockReturnValue(false)
      pressCopyShortcut()
      expect(copyToastText()).toBe(copyFailureHint)
      act(() => {
        vi.advanceTimersByTime(1000)
      })
      expect(copyToastText()).toBe(copyFailureHint)
    }
  })

  it.each(copyOutcomes)('clears the %s copy hint when output evicts the entire range', (result, hint) => {
    setExecCommand(() => result)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.setSelection(retainedText, { start: { x: 0, y: 1 }, end: { x: 11, y: 2 } })
    pressCopyShortcut()
    expect(copyToastText()).toBe(hint)

    for (const marker of term.markers) {
      marker.dispose()
    }
    term.selectionText = ''
    term.selectionPosition = undefined
    act(() => term.emitWriteParsed())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(copyOutcomes)('does not show the %s copy hint if the range is gone by the copy result', (result) => {
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.setSelection('BEFORE')
    setExecCommand(() => false)
    pressCopyShortcut()
    expect(copyToastText()).toBe(copyFailureHint)
    term.registerMarker.mockClear()
    setExecCommand(() => {
      term.selectionText = ''
      term.selectionPosition = undefined
      return result
    })
    expect(pressCopyShortcut().defaultPrevented).toBe(true)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(term.registerMarker).not.toHaveBeenCalled()
    expect(term.markers.every((marker) => marker.isDisposed)).toBe(true)
  })

  it.each([
    ['the range moves to a different row without the marker', (term: InstanceType<typeof MockTerminal>) => {
      term.selectionPosition = { start: { x: 0, y: 1 }, end: { x: 9, y: 1 } }
    }],
    ['a duplicate word replaces the selected row at the same position', (term: InstanceType<typeof MockTerminal>) => {
      term.markers[0]?.dispose()
    }],
    ['the active buffer changes', (term: InstanceType<typeof MockTerminal>) => {
      term.buffer.active.type = 'alternate'
    }],
  ] as const)('clears the copy hint when %s', (_name, change) => {
    setExecCommand(() => false)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.setSelection('DUPLICATE', { start: { x: 0, y: 0 }, end: { x: 9, y: 0 } })
    pressCopyShortcut()
    expect(copyToastText()).toBe(copyFailureHint)

    term.getSelection.mockClear()
    act(() => change(term))
    expect(term.getSelection).not.toHaveBeenCalled()
    expect(copyToastText()).toBe(copyFailureHint)
    act(() => term.emitWriteParsed())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(copyOutcomes)('clears the %s copy hint when an Alt-drag changes selection text at the same endpoints', (result, hint) => {
    setExecCommand(() => result)
    render(<Terminal host="127.0.0.1" port={19020} id="selection-gesture" />)
    const viewport = document.getElementById('selection-gesture')!
    const term = terminalInstances[0]
    term.setSelection('CDEFGHIJKL\nabcde', { start: { x: 2, y: 0 }, end: { x: 5, y: 1 } })
    vi.useFakeTimers()
    pressCopyShortcut()
    expect(copyToastText()).toBe(hint)

    fireEvent.mouseDown(viewport, { button: 0, altKey: true })
    // xterm completes the gesture on the document, also for releases outside the viewport.
    document.addEventListener('mouseup', () => {
      term.selectionText = 'CDE\ncde'
    }, { once: true })
    fireEvent.mouseUp(document.body, { button: 0, altKey: true })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    if (result) {
      setExecCommand(() => false)
      pressCopyShortcut()
      act(() => {
        vi.advanceTimersByTime(2000)
      })
      expect(copyToastText()).toBe(copyFailureHint)
    }
  })

  it('keeps the original deadline when an ordinary drag or same-text Alt-drag leaves public selection unchanged', () => {
    setExecCommand(() => true)
    render(<Terminal host="127.0.0.1" port={19020} id="selection-gesture" />)
    const viewport = document.getElementById('selection-gesture')!
    const term = terminalInstances[0]
    term.setSelection(retainedText, { start: { x: 0, y: 0 }, end: { x: 11, y: 1 } })
    vi.useFakeTimers()
    pressCopyShortcut()
    expect(copyToastText()).toBe(copySuccessHint)
    act(() => {
      vi.advanceTimersByTime(1000)
    })

    term.getSelection.mockClear()
    fireEvent.mouseDown(document.body, { button: 0 })
    fireEvent.mouseUp(document.body, { button: 0 })
    expect(term.getSelection).not.toHaveBeenCalled()
    fireEvent.mouseDown(viewport, { button: 0 })
    fireEvent.mouseUp(viewport, { button: 0 })
    fireEvent.mouseDown(viewport, { button: 0, altKey: true })
    fireEvent.mouseUp(viewport, { button: 0, altKey: true })
    expect(term.markers.map((marker) => marker.line)).toEqual([0, 1])
    act(() => {
      vi.advanceTimersByTime(999)
    })
    expect(copyToastText()).toBe(copySuccessHint)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('clears the copy hint when output overwrites selected text in place', () => {
    setExecCommand(() => false)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.setSelection('BEFORE')
    pressCopyShortcut()
    expect(copyToastText()).toBe(copyFailureHint)

    term.selectionText = 'AFTER!'
    act(() => term.emitWriteParsed())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('clears the copy hint when only the end row marker is invalidated', () => {
    setExecCommand(() => false)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.setSelection('HEAD\nDUPLICATE\nDUPLICATE', { start: { x: 0, y: 0 }, end: { x: 9, y: 2 } })
    pressCopyShortcut()
    expect(copyToastText()).toBe(copyFailureHint)

    term.markers[1]?.dispose()
    act(() => term.emitWriteParsed())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the copy hint on width-only resize until reflow changes the selection', () => {
    setExecCommand(() => false)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.setSelection(retainedText, { start: { x: 0, y: 0 }, end: { x: 11, y: 1 } })
    pressCopyShortcut()
    expect(copyToastText()).toBe(copyFailureHint)

    act(() => term.resizeWidth(90))
    expect(copyToastText()).toBe(copyFailureHint)

    term.selectionText = 'KEEP-FIRST\nKEEP'
    term.selectionPosition = { start: { x: 0, y: 0 }, end: { x: 4, y: 1 } }
    act(() => term.resizeWidth(70))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the selection and shows a localized accessible hint when the browser reports copy failure', async () => {
    const cases = [
      {
        language: 'en-US',
        hint: 'Could not copy the selected text. Copy it manually from the terminal.',
        successHint: 'Copied the selected text.',
      },
      {
        language: 'zh-CN',
        hint: '无法复制所选文本。请从终端手动复制。',
        successHint: '已复制所选文本',
      },
    ]

    for (const [index, entry] of cases.entries()) {
      await i18n.changeLanguage(entry.language)
      const execCommand = vi.fn(() => false)
      setExecCommand(execCommand)
      const readText = vi.fn()
      const permissionQuery = vi.fn()
      vi.stubGlobal('navigator', {
        platform: navigator.platform,
        clipboard: { readText },
        permissions: { query: permissionQuery },
      })

      const { unmount } = render(<Terminal host="127.0.0.1" port={19020 + index} />)
      await waitFor(() => expect(customKeyHandlers).toHaveLength(index + 1))
      const term = terminalInstances[index]
      const handler = customKeyHandlers[index]
      const download = await screen.findByRole('button')
      download.focus()
      term.setSelection('selected terminal text')

      let handled: boolean | undefined
      act(() => {
        handled = handler(
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
        )
      })

      expect(handled).toBe(false)
      expect(execCommand).toHaveBeenCalledWith('copy')
      expect(term.selectionText).toBe('selected terminal text')
      expect(term.hasSelection()).toBe(true)
      expect(term.clearSelection).not.toHaveBeenCalled()
      const hint = screen.getByRole('alert')
      expect(hint).toHaveTextContent(entry.hint)
      expect(hint.closest('.bp6-toast')).toHaveClass('bp6-intent-danger')
      expect(hint).toBeVisible()
      expect(download).toHaveFocus()
      expect(hint).not.toHaveFocus()
      expect(readText).not.toHaveBeenCalled()
      expect(permissionQuery).not.toHaveBeenCalled()

      execCommand.mockReturnValue(true)
      act(() => {
        handled = handler(
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
        )
      })
      expect(copyToastText()).toBe(entry.successHint)

      execCommand.mockReturnValue(false)
      act(() => {
        handled = handler(
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
        )
      })
      expect(copyToastText()).toBe(entry.hint)
      act(() => {
        term.setSelection('')
      })
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      unmount()
    }
  })

  it('treats resultless, unsupported and throwing copy calls as neutral and preserves selection', async () => {
    const readText = vi.fn()
    const permissionQuery = vi.fn()
    vi.stubGlobal('navigator', {
      platform: navigator.platform,
      clipboard: { readText },
      permissions: { query: permissionQuery },
    })
    const scenarios = [
      () => setExecCommand(vi.fn(() => undefined)),
      () => setExecCommand(undefined),
      () => setExecCommand(vi.fn(() => {
        throw new Error('copy unavailable')
      })),
    ]

    for (const [index, setup] of scenarios.entries()) {
      setup()
      const { unmount } = render(<Terminal host="127.0.0.1" port={19020 + index} />)
      await waitFor(() => expect(customKeyHandlers).toHaveLength(index + 1))
      const term = terminalInstances[index]
      term.setSelection('selected terminal text')
      const event = new KeyboardEvent('keydown', {
        key: 'c',
        ctrlKey: true,
        cancelable: true,
      })
      let handled: boolean | undefined
      act(() => {
        handled = customKeyHandlers[index](event)
      })

      expect(handled).toBe(false)
      expect(event.defaultPrevented).toBe(false)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(term.selectionText).toBe('selected terminal text')
      expect(term.hasSelection()).toBe(true)
      expect(term.clearSelection).not.toHaveBeenCalled()
      unmount()
    }
    expect(readText).not.toHaveBeenCalled()
    expect(permissionQuery).not.toHaveBeenCalled()
  })

  it('shows a localized accessible success toast and clears it on selection change', async () => {
    const cases = [
      { language: 'en-US', hint: 'Copied the selected text.' },
      { language: 'zh-CN', hint: '已复制所选文本' },
    ]

    for (const [index, entry] of cases.entries()) {
      await i18n.changeLanguage(entry.language)
      const execCommand = vi.fn(() => true)
      setExecCommand(execCommand)
      const readText = vi.fn()
      const permissionQuery = vi.fn()
      vi.stubGlobal('navigator', {
        platform: navigator.platform,
        clipboard: { readText },
        permissions: { query: permissionQuery },
      })

      const { unmount } = render(<Terminal host="127.0.0.1" port={19020 + index} />)
      await waitFor(() => expect(customKeyHandlers).toHaveLength(index + 1))
      const term = terminalInstances[index]
      const button = await screen.findByRole('button')
      button.focus()
      term.setSelection('selected terminal text')

      let handled: boolean | undefined
      act(() => {
        handled = customKeyHandlers[index](
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
        )
      })

      expect(handled).toBe(false)
      const hint = screen.getByRole('alert')
      expect(hint).toHaveTextContent(entry.hint)
      expect(hint.closest('.bp6-toast')).toHaveClass('bp6-intent-success')
      expect(hint).toBeVisible()
      expect(button).toHaveFocus()
      expect(hint).not.toHaveFocus()
      expect(readText).not.toHaveBeenCalled()
      expect(permissionQuery).not.toHaveBeenCalled()

      act(() => {
        term.setSelection('')
      })
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      unmount()
    }
  })

  it.each([false, true])('uses the mount deadline and replaces the toast with reduced motion %s', async (reducedMotion) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: reducedMotion && query === '(prefers-reduced-motion: reduce)' }))
    const animate = vi.fn(() => ({ cancel: vi.fn() }))
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
    const execCommand = vi.fn(() => true)
    setExecCommand(execCommand)
    const { unmount } = render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    const term = terminalInstances[0]
    term.setSelection('selected terminal text')

    vi.useFakeTimers()
    pressCopyShortcut()
    const firstToast = screen.getByRole('alert')
    act(() => vi.advanceTimersByTime(1000))
    pressCopyShortcut()
    const secondToast = screen.getByRole('alert')
    expect(secondToast).not.toBe(firstToast)
    expect(secondToast).toHaveTextContent(copySuccessHint)
    expect(animate).toHaveBeenCalledTimes(reducedMotion ? 0 : 2)
    expect(term.markers[0]?.isDisposed).toBe(true)
    expect(term.markers[1]?.isDisposed).toBe(false)

    act(() => vi.advanceTimersByTime(1999))
    expect(screen.getByRole('alert')).toBe(secondToast)
    act(() => vi.advanceTimersByTime(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(term.markers[1]?.isDisposed).toBe(true)

    pressCopyShortcut()
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    expect(term.markers[2]?.isDisposed).toBe(false)
    unmount()
    expect(term.markers[2]?.isDisposed).toBe(true)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(clearTimeoutSpy).toHaveBeenCalled()
  })

  it('preserves an existing success hint and its timer across a no-result attempt', async () => {
    const execCommand = vi.fn((): boolean | undefined => true)
    setExecCommand(execCommand)
    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    terminalInstances[0].setSelection('selected terminal text')

    vi.useFakeTimers()
    try {
      act(() => {
        customKeyHandlers[0](
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
        )
      })
      expect(copyToastText()).toBe('Copied the selected text.')
      act(() => {
        vi.advanceTimersByTime(1000)
      })

      execCommand.mockReturnValue(undefined)
      const retryEvent = new KeyboardEvent('keydown', {
        key: 'c',
        ctrlKey: true,
        cancelable: true,
      })
      let handled: boolean | undefined
      act(() => {
        handled = customKeyHandlers[0](retryEvent)
      })
      expect(handled).toBe(false)
      expect(retryEvent.defaultPrevented).toBe(false)
      expect(copyToastText()).toBe('Copied the selected text.')

      act(() => {
        vi.advanceTimersByTime(999)
      })
      expect(copyToastText()).toBe('Copied the selected text.')
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels the success timer when failure replaces success', async () => {
    const execCommand = vi.fn((): boolean | undefined => true)
    setExecCommand(execCommand)
    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    terminalInstances[0].setSelection('selected terminal text')

    vi.useFakeTimers()
    try {
      act(() => {
        customKeyHandlers[0](
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
        )
      })
      expect(copyToastText()).toBe('Copied the selected text.')
      act(() => {
        vi.advanceTimersByTime(1000)
      })

      execCommand.mockReturnValue(false)
      act(() => {
        customKeyHandlers[0](
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
        )
      })
      expect(copyToastText()).toBe(
        'Could not copy the selected text. Copy it manually from the terminal.',
      )
      act(() => {
        vi.advanceTimersByTime(2000)
      })
      expect(copyToastText()).toBe(
        'Could not copy the selected text. Copy it manually from the terminal.',
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears success and failure hints on disconnect and clears success on effect reset', async () => {
    for (const [index, result] of [true, false].entries()) {
      const execCommand = vi.fn(() => result)
      setExecCommand(execCommand)
      const { unmount } = render(<Terminal host="127.0.0.1" port={19020 + index} />)
      await waitFor(() => expect(customKeyHandlers).toHaveLength(index + 1))
      const term = terminalInstances[index]
      term.setSelection('selected terminal text')
      act(() => {
        customKeyHandlers[index](
          new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
        )
      })
      const expected = result
        ? 'Copied the selected text.'
        : 'Could not copy the selected text. Copy it manually from the terminal.'
      expect(copyToastText()).toBe(expected)

      act(() => {
        MockWebSocket.instances[index].disconnect()
      })
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(term.markers.every((marker) => marker.isDisposed)).toBe(true)
      const disconnected = screen.getByText('Disconnected from Challenge')
      expect(disconnected.closest('[role="status"]')).not.toBeNull()
      unmount()
    }

    const execCommand = vi.fn(() => true)
    setExecCommand(execCommand)
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const { rerender, unmount } = render(<Terminal host="127.0.0.1" port={19030} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(3))
    const handlerIndex = customKeyHandlers.length - 1
    const oldTerminal = terminalInstances[handlerIndex]
    oldTerminal.setSelection('selected terminal text')
    act(() => {
      customKeyHandlers[handlerIndex](
        new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
      )
    })
    expect(copyToastText()).toBe('Copied the selected text.')

    rerender(<Terminal host="127.0.0.1" port={19031} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(4))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(clearTimeoutSpy).toHaveBeenCalled()
    expect(oldTerminal.markers.every((marker) => marker.isDisposed)).toBe(true)
    oldTerminal.getSelection.mockClear()
    oldTerminal.getSelectionPosition.mockClear()
    oldTerminal.registerMarker.mockClear()
    act(() => {
      oldTerminal.emitWriteParsed()
      oldTerminal.resizeWidth(90)
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(oldTerminal.getSelection).not.toHaveBeenCalled()
    expect(oldTerminal.getSelectionPosition).not.toHaveBeenCalled()
    expect(oldTerminal.registerMarker).not.toHaveBeenCalled()
    unmount()
  })

  it('keeps disabled-stdin no-selection Ctrl+C delegated to xterm without app copy or hint', async () => {
    const execCommand = vi.fn(() => false)
    setExecCommand(execCommand)
    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    act(() => {
      MockWebSocket.instances[0].disconnect()
    })
    const term = terminalInstances[0]
    expect(term.options.disableStdin).toBe(true)
    term.setSelection('')

    const event = new KeyboardEvent('keydown', {
      key: 'c',
      ctrlKey: true,
      cancelable: true,
    })
    let handled: boolean | undefined
    act(() => {
      handled = customKeyHandlers[0](event)
    })
    expect(handled).toBe(true)
    expect(event.defaultPrevented).toBe(false)
    expect(execCommand).not.toHaveBeenCalled()
    expect(screen.queryByText('Copied the selected text.')).toBeNull()
    expect(screen.queryByText('Could not copy the selected text. Copy it manually from the terminal.')).toBeNull()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('delegates Ctrl+C when column selection endpoints differ but no text is selected', () => {
    const copy = vi.fn(() => true)
    setExecCommand(copy)
    render(<Terminal host="127.0.0.1" port={19020} />)
    const term = terminalInstances[0]
    term.selectionPosition = { start: { x: 3, y: 0 }, end: { x: 3, y: 2 } }
    term.hasSelection.mockReturnValue(true)
    const event = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true })

    let handled: boolean | undefined
    act(() => {
      handled = customKeyHandlers[0](event)
    })
    expect(handled).toBe(true)
    expect(event.defaultPrevented).toBe(false)
    expect(copy).not.toHaveBeenCalled()
    expect(term.registerMarker).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('preserves the terminal interrupt when Ctrl+C has no selection', async () => {
    const execCommand = vi.fn(() => false)
    setExecCommand(execCommand)

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    terminalInstances[0].setSelection('')

    let handled: boolean | undefined
    act(() => {
      handled = customKeyHandlers[0](
        new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }),
      )
    })

    expect(handled).toBe(true)
    expect(execCommand).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('treats physical and legacy Ctrl+C signals with a selection as copy without input', async () => {
    const execCommand = vi.fn(() => true)
    setExecCommand(execCommand)

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    const term = terminalInstances[0]

    for (const event of [
      keyboardEventWithKeyCode({ key: 'с', code: 'KeyC', ctrlKey: true }, 67),
      keyboardEventWithKeyCode({ key: 'с', ctrlKey: true }, 67),
    ]) {
      term.setSelection('selected terminal text')
      let handled: boolean | undefined
      act(() => {
        handled = customKeyHandlers[0](event)
      })
      expect(handled).toBe(false)
      expect(copyToastText()).toBe('Copied the selected text.')
    }
    expect(execCommand).toHaveBeenCalledTimes(2)
    expect(execCommand).toHaveBeenNthCalledWith(1, 'copy')
    expect(execCommand).toHaveBeenNthCalledWith(2, 'copy')

    act(() => {
      term.setSelection('')
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    const noSelectionEvent = keyboardEventWithKeyCode(
      { key: 'с', code: 'KeyC', ctrlKey: true },
      67,
    )
    let handled: boolean | undefined
    act(() => {
      handled = customKeyHandlers[0](noSelectionEvent)
    })
    expect(handled).toBe(true)
    expect(execCommand).toHaveBeenCalledTimes(2)
  })

  it('falls back to logical c/C only when legacy keyCode is 0', async () => {
    const execCommand = vi.fn(() => true)
    setExecCommand(execCommand)

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    terminalInstances[0].setSelection('selected terminal text')

    for (const event of [
      keyboardEventWithKeyCode({ key: 'c', ctrlKey: true }, 0),
      keyboardEventWithKeyCode({ key: 'C', ctrlKey: true }, 0),
    ]) {
      let handled: boolean | undefined
      act(() => {
        handled = customKeyHandlers[0](event)
      })
      expect(handled).toBe(false)
      expect(copyToastText()).toBe('Copied the selected text.')
    }
    expect(execCommand).toHaveBeenCalledTimes(2)

    const logicalNotC = keyboardEventWithKeyCode(
      { key: 'm', code: 'KeyC', ctrlKey: true, cancelable: true },
      0,
    )
    let handled: boolean | undefined
    act(() => {
      handled = customKeyHandlers[0](logicalNotC)
    })
    expect(handled).toBe(true)
    expect(logicalNotC.defaultPrevented).toBe(false)
    expect(execCommand).toHaveBeenCalledTimes(2)
  })

  it('leaves remapped logical Ctrl+M and Ctrl+J with a selection to xterm control-byte handling', async () => {
    const execCommand = vi.fn(() => true)
    setExecCommand(execCommand)

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    terminalInstances[0].setSelection('selected terminal text')

    for (const event of [
      keyboardEventWithKeyCode(
        { key: 'm', code: 'KeyC', ctrlKey: true, cancelable: true },
        77,
      ),
      keyboardEventWithKeyCode(
        { key: 'j', code: 'KeyC', ctrlKey: true, cancelable: true },
        74,
      ),
      keyboardEventWithKeyCode(
        { key: 'c', code: 'KeyC', ctrlKey: true, cancelable: true },
        74,
      ),
    ]) {
      let handled: boolean | undefined
      act(() => {
        handled = customKeyHandlers[0](event)
      })
      expect(handled).toBe(true)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(execCommand).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps a prior copy-failure hint when a selected retry reports no result', async () => {
    const execCommand = vi.fn((): boolean | undefined => false)
    setExecCommand(execCommand)

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    const term = terminalInstances[0]
    term.setSelection('selected terminal text')

    let handled: boolean | undefined
    act(() => {
      handled = customKeyHandlers[0](
        new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true }),
      )
    })
    expect(handled).toBe(false)
    const failureHint = 'Could not copy the selected text. Copy it manually from the terminal.'
    expect(copyToastText()).toBe(failureHint)

    const retryScenarios = [
      () => setExecCommand(vi.fn(() => undefined)),
      () => setExecCommand(undefined),
      () => setExecCommand(vi.fn(() => {
        throw new Error('copy unavailable')
      })),
    ]
    for (const setup of retryScenarios) {
      setup()
      const retryEvent = new KeyboardEvent('keydown', {
        key: 'c',
        ctrlKey: true,
        cancelable: true,
      })
      act(() => {
        handled = customKeyHandlers[0](retryEvent)
      })
      expect(handled).toBe(false)
      expect(retryEvent.defaultPrevented).toBe(false)
      expect(copyToastText()).toBe(failureHint)
      expect(term.selectionText).toBe('selected terminal text')
      expect(term.hasSelection()).toBe(true)
      expect(term.clearSelection).not.toHaveBeenCalled()
    }
  })

  it('leaves Ctrl+Shift+C, Shift+Insert and non-macOS Meta+C to existing handling', async () => {
    vi.stubGlobal('navigator', { ...navigator, platform: 'Linux x86_64' })
    const execCommand = vi.fn(() => true)
    setExecCommand(execCommand)

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(customKeyHandlers).toHaveLength(1))
    terminalInstances[0].setSelection('selected terminal text')

    for (const event of [
      keyboardEventWithKeyCode(
        { key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true, cancelable: true },
        67,
      ),
      keyboardEventWithKeyCode(
        { key: 'c', code: 'KeyC', metaKey: true, cancelable: true },
        67,
      ),
      keyboardEventWithKeyCode(
        { key: 'Insert', code: 'Insert', shiftKey: true, cancelable: true },
        45,
      ),
    ]) {
      let handled: boolean | undefined
      act(() => {
        handled = customKeyHandlers[0](event)
      })
      expect(handled).toBe(true)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(execCommand).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('locally renders input for raw TCP Challenges when local echo is enabled', async () => {
    const { unmount } = render(
      <Terminal host="127.0.0.1" port={19020} localEcho />,
    )
    await waitFor(() => expect(dataHandlers).toHaveLength(1))

    act(() => {
      dataHandlers[0]('pasted command\rnext')
      dataHandlers[0]('\u007f\u007f\u007f\u007f\u007f')
    })

    expect(terminalInstances[0].write).toHaveBeenNthCalledWith(1, 'pasted command\r\nnext')
    expect(terminalInstances[0].write).toHaveBeenNthCalledWith(2, '\b \b\b \b\b \b\b \b')

    unmount()
    expect(dataSubscriptions[0].dispose).toHaveBeenCalledTimes(1)
  })

  it('fits from observed container size and reports changed PTY dimensions', async () => {
    const onPtyResize = vi.fn()
    render(<Terminal host="127.0.0.1" port={19020} onPtyResize={onPtyResize} />)

    await waitFor(() => expect(MockResizeObserver.instances).toHaveLength(1))
    expect(MockResizeObserver.instances[0].observe).toHaveBeenCalled()

    act(() => {
      MockResizeObserver.instances[0].callback(
        [{ contentRect: { width: 800, height: 600 } } as ResizeObserverEntry],
        MockResizeObserver.instances[0] as unknown as ResizeObserver,
      )
    })

    await waitFor(() => {
      expect(onPtyResize).toHaveBeenCalledWith({ cols: 100, rows: 40 })
    })
  })

  it('closes the socket, observer, and terminal on unmount', async () => {
    const { unmount } = render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1))
    const socket = MockWebSocket.instances[0]
    const observer = MockResizeObserver.instances[0]
    const term = terminalInstances[0]

    unmount()

    expect(socket.close).toHaveBeenCalled()
    expect(observer.disconnect).toHaveBeenCalled()
    expect(term.dispose).toHaveBeenCalled()
  })

  it('replaces the previous connection when the endpoint changes', async () => {
    const { rerender } = render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1))
    const first = MockWebSocket.instances[0]

    rerender(<Terminal host="127.0.0.1" port={19021} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(2))

    expect(first.close).toHaveBeenCalled()
    expect(MockWebSocket.instances[1].url).toBe('ws://127.0.0.1:19021')
  })

  it('survives Strict Mode setup-cleanup-setup with exactly one live socket', async () => {
    render(
      <React.StrictMode>
        <Terminal host="127.0.0.1" port={19020} />
      </React.StrictMode>,
    )

    await waitFor(() => {
      const openSockets = MockWebSocket.instances.filter(
        (socket) => socket.readyState !== MockWebSocket.CLOSED && !socket.close.mock.calls.length,
      )
      // After Strict Mode remount, prior sockets are closed; one live remains.
      const live = MockWebSocket.instances.filter((socket) => !socket.close.mock.calls.length)
      expect(live).toHaveLength(1)
      expect(openSockets.length).toBeLessThanOrEqual(1)
    })
  })

  it('exposes keyboard-accessible retry and exit controls after disconnect without terminal key listeners', async () => {
    const onExit = vi.fn()
    const user = userEvent.setup()
    render(<Terminal host="127.0.0.1" port={19020} onExit={onExit} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1))

    act(() => {
      MockWebSocket.instances[0].open()
    })
    act(() => {
      MockWebSocket.instances[0].disconnect()
    })

    const retry = await screen.findByRole('button', { name: /retry/i })
    screen.getByRole('button', { name: /exit/i })
    expect(terminalInstances[0].onKey).not.toHaveBeenCalled()

    await user.click(retry)
    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(1)
    })

    act(() => {
      MockWebSocket.instances[MockWebSocket.instances.length - 1].disconnect()
    })
    await screen.findByRole('button', { name: /exit/i })
    await user.click(screen.getByRole('button', { name: /exit/i }))
    expect(onExit).toHaveBeenCalledTimes(1)
  })

  it('downloads retained multiline and non-ASCII text as a plain .txt file without upload or storage', async () => {
    const user = userEvent.setup()
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open')
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, 'send')
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const indexedDBOpen = vi.fn()
    vi.stubGlobal('indexedDB', { open: indexedDBOpen })
    const downloads = captureDownloads()

    render(<Terminal host="127.0.0.1" port={19020} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1))
    act(() => {
      MockWebSocket.instances[0].open()
    })
    terminalInstances[0].setBuffer(['first line', '第二行 café π', '', ''])

    const download = await screen.findByRole('button', { name: 'Export current session' })
    await user.click(download)

    expect(downloads).toHaveLength(1)
    expect(downloads[0].filename).toBe('terminal.txt')
    expect(downloads[0].blob.type).toBe('text/plain;charset=utf-8')
    expect(await readBlobText(downloads[0].blob)).toBe('first line\n第二行 café π')
    expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled()
    expect(MockWebSocket.instances).toHaveLength(1)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(xhrOpen).not.toHaveBeenCalled()
    expect(xhrSend).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(indexedDBOpen).not.toHaveBeenCalled()
    expect(terminalInstances[0].dispose).not.toHaveBeenCalled()
    expect(MockWebSocket.instances[0].close).not.toHaveBeenCalled()
  })

  it('keeps download available after disconnect and allows Retry or Exit independently', async () => {
    const user = userEvent.setup()
    const downloads = captureDownloads()

    const onExit = vi.fn()
    const first = render(<Terminal host="127.0.0.1" port={19020} onExit={onExit} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1))
    act(() => {
      MockWebSocket.instances[0].open()
    })
    terminalInstances[0].setBuffer(['retained after disconnect'])
    act(() => {
      MockWebSocket.instances[0].disconnect()
    })

    await screen.findByText('Disconnected from Challenge')
    const download = await screen.findByRole('button', { name: 'Export current session' })
    await user.click(download)
    expect(await readBlobText(downloads[0].blob)).toBe('retained after disconnect')

    expect(MockWebSocket.instances).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Exit' }))
    expect(onExit).toHaveBeenCalledTimes(1)
    expect(MockWebSocket.instances).toHaveLength(1)
    first.unmount()

    const secondExit = vi.fn()
    const second = render(<Terminal host="127.0.0.1" port={19021} onExit={secondExit} />)
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(2))
    act(() => {
      MockWebSocket.instances[1].open()
    })
    terminalInstances[1].setBuffer(['old retry buffer'])
    act(() => {
      MockWebSocket.instances[1].disconnect()
    })
    await screen.findByText('Disconnected from Challenge')
    expect(screen.getByRole('button', { name: 'Export current session' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(3))
    expect(secondExit).not.toHaveBeenCalled()
    expect(terminalInstances[1].dispose).toHaveBeenCalled()
    expect(terminalInstances).toHaveLength(3)

    terminalInstances[2].setBuffer(['fresh connection text'])
    await user.click(screen.getByRole('button', { name: 'Export current session' }))
    expect(await readBlobText(downloads[1].blob)).toBe('fresh connection text')
    second.unmount()
  })

  it('ends access to replaced, unmounted and reopened terminal buffers without persistence', async () => {
    const user = userEvent.setup()
    const downloads = captureDownloads()
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const sessions: Array<{ getVisibleText: () => string }> = []
    const { rerender, unmount } = render(
      <Terminal host="127.0.0.1" port={19020} onSession={(session) => sessions.push(session)} />,
    )
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1))
    act(() => {
      MockWebSocket.instances[0].open()
    })
    terminalInstances[0].setBuffer(['old endpoint text', '旧终端文本'])
    const oldSession = sessions[sessions.length - 1]
    expect(oldSession.getVisibleText()).toBe('old endpoint text\n旧终端文本')

    rerender(
      <Terminal host="127.0.0.1" port={19021} onSession={(session) => sessions.push(session)} />,
    )
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(2))
    const endpointSession = sessions[sessions.length - 1]
    expect(endpointSession).not.toBe(oldSession)
    expect(endpointSession.getVisibleText()).toBe('')
    expect(oldSession.getVisibleText()).toBe('')
    terminalInstances[1].setBuffer(['new endpoint text'])
    await user.click(screen.getByRole('button', { name: 'Export current session' }))
    expect(await readBlobText(downloads[0].blob)).toBe('new endpoint text')
    expect(terminalInstances[0].dispose).toHaveBeenCalled()

    unmount()
    expect(oldSession.getVisibleText()).toBe('')
    expect(endpointSession.getVisibleText()).toBe('')
    expect(screen.queryByRole('button', { name: 'Export current session' })).toBeNull()

    const freshSessions: Array<{ getVisibleText: () => string }> = []
    const fresh = render(
      <Terminal host="127.0.0.1" port={19022} onSession={(session) => freshSessions.push(session)} />,
    )
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(3))
    const freshSession = freshSessions[freshSessions.length - 1]
    expect(freshSession.getVisibleText()).toBe('')
    terminalInstances[2].setBuffer(['fresh mount text'])
    await user.click(screen.getByRole('button', { name: 'Export current session' }))
    const content = await readBlobText(downloads[1].blob)
    expect(content).toBe('fresh mount text')
    expect(content).not.toContain('old endpoint text')
    expect(content).not.toContain('旧终端文本')
    expect(setItem).not.toHaveBeenCalled()
    fresh.unmount()
  })

  it('localizes the download action and scope explanation with accessible description and keyboard activation', async () => {
    const user = userEvent.setup()
    const downloads = captureDownloads()
    const cases = [
      {
        language: 'en-US',
        label: 'Export current session',
        scope: 'This saves a plain-text file with only the text currently retained in this terminal. Earlier text that was evicted or discarded is not included. Save before the terminal is replaced, the page is refreshed, or you leave or switch Labs.',
      },
      {
        language: 'zh-CN',
        label: '导出当前会话',
        scope: '此操作会保存一个纯文本文件，其中仅包含此终端当前保留的文本。之前已移出或丢弃的文本不会包含在内。请在终端被替换、刷新页面或离开或切换实验之前保存。',
      },
    ]

    for (const [index, entry] of cases.entries()) {
      await i18n.changeLanguage(entry.language)
      const { unmount } = render(<Terminal host="127.0.0.1" port={19020 + index} />)
      await waitFor(() => expect(MockWebSocket.instances).toHaveLength(index + 1))
      act(() => {
        MockWebSocket.instances[index].open()
      })
      terminalInstances[index].setBuffer([`${entry.language} retained text`])

      const button = await screen.findByRole('button', { name: entry.label })
      expect(button).toHaveAccessibleName(entry.label)
      expect(button).toHaveAccessibleDescription(entry.scope)
      expect(screen.getByText(entry.scope)).toBeVisible()

      await user.tab()
      expect(button).toHaveFocus()
      await user.keyboard('{Enter}')
      expect(downloads).toHaveLength(index + 1)
      expect(await readBlobText(downloads[index].blob)).toBe(`${entry.language} retained text`)
      expect(terminalInstances[index].attachCustomKeyEventHandler).toHaveBeenCalledTimes(1)
      expect(terminalInstances[index].onKey).not.toHaveBeenCalled()
      unmount()
    }
  })
})
