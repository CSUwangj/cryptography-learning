import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Classes, Intent, Toast } from '@blueprintjs/core'
import { Terminal as XTerm, type IBuffer, type IMarker } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { AttachAddon } from '@xterm/addon-attach'
import '@xterm/xterm/css/xterm.css'

import styled from '@emotion/styled'

const TerminalRoot = styled.div`
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  width: 100%;

  > [data-terminal-container] {
    max-width: 100%;
    min-width: 0;
    width: 100%;
  }
`

const TerminalActions = styled.div`
  align-items: flex-start;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
  max-width: 100%;
  min-width: 0;
  width: 100%;
`

const TerminalDownloadButton = styled.button`
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 3px;
  color: inherit;
  cursor: pointer;
  font: inherit;
  max-width: 100%;
  padding: 4px 10px;
  text-align: left;
  white-space: normal;

  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
`

const TerminalScope = styled.p`
  margin: 0;
  max-width: 100%;
  min-width: 0;
  overflow-wrap: anywhere;
`

const CopyToastGate = styled.div`
  max-width: 100%;
  pointer-events: auto;

  > .${Classes.TOAST} {
    pointer-events: none;
  }
`

// Keep pointer presses on the overlay from blurring xterm or reaching its selection handler.
function keepTerminalFocus(event: React.MouseEvent<HTMLDivElement>) {
  event.preventDefault()
  event.stopPropagation()
}

function removeToastTabStop(element: HTMLDivElement | null) {
  if (element) {
    element.tabIndex = -1
  }
}

function playCopyToastEntrance(element: HTMLDivElement | null) {
  if (!element || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return
  }
  // Use Blueprint's bottom entrance without its sibling and exit transitions.
  const animation = element.animate?.([
    { transform: 'translateY(60px)' },
    { transform: 'translateY(0px)' },
  ], { duration: 300, easing: 'cubic-bezier(0.54, 1.12, 0.38, 1.11)', fill: 'backwards' })
  return animation && (() => animation.cancel())
}

export type TerminalProps = {
  /** Complete `ws:` / `wss:` Challenge URL. Preferred over host/port. */
  url?: string
  host?: string
  port?: number
  id?: string
  onExit?: () => void
  /** Render input locally for raw TCP Challenges that do not provide PTY echo. */
  localEcho?: boolean
  /** Called after a successful local fit when the caller’s protocol can apply PTY size. */
  onPtyResize?: (dimensions: { cols: number, rows: number }) => void
}

type TerminalViewProps = TerminalProps & {
  /** Harness-only session probe; not part of the public module contract. */
  onSession?: (session: { getVisibleText: () => string }) => void
}

function resolveChallengeWsUrl(
  input: { url?: string, host?: string, port?: number },
  pageProtocol: string,
): string {
  if (input.url !== undefined) {
    if (!/^wss?:\/\//i.test(input.url)) {
      throw new Error('Terminal URL must be a complete ws: or wss: URL')
    }
    return input.url
  }
  if (input.host === undefined || input.port === undefined) {
    throw new Error('Terminal requires a complete ws/wss URL or host and port')
  }
  const scheme = pageProtocol === 'https:' ? 'wss:' : 'ws:'
  return `${scheme}//${input.host}:${input.port}`
}

function shouldReleaseNativePaste(event: KeyboardEvent): boolean {
  if (event.type !== 'keydown') {
    return false
  }
  if (event.altKey) {
    return false
  }
  if (!(event.ctrlKey || event.metaKey)) {
    return false
  }
  return event.key === 'v' || event.key === 'V'
}

function getCopyShortcut(event: KeyboardEvent, isMac: boolean): 'ctrl-c' | 'copy-only' | undefined {
  if (event.type !== 'keydown' || event.altKey || event.shiftKey || event.ctrlKey === event.metaKey) {
    return
  }
  if (event.ctrlKey && event.key === 'Insert') {
    return 'copy-only'
  }
  // Match xterm's sole-Ctrl ^C keyCode; logical c/C covers synthetic keyCode-0 events.
  const isC = event.keyCode ? event.keyCode === 67 : event.key === 'c' || event.key === 'C'
  if (isC) {
    return event.ctrlKey ? 'ctrl-c' : isMac ? 'copy-only' : undefined
  }
}

// Only an explicit boolean is a browser copy outcome; unsupported or throwing calls are no-result.
function requestNativeCopy(): boolean | undefined {
  if (typeof document.execCommand !== 'function') {
    return undefined
  }
  try {
    const result = document.execCommand('copy')
    return typeof result === 'boolean' ? result : undefined
  } catch {
    return undefined
  }
}

function renderLocalEcho(
  data: string,
  currentInputLength: number,
): { output: string, inputLength: number } {
  const input = data
    .replaceAll('\x1b[200~', '')
    .replaceAll('\x1b[201~', '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replaceAll('\r\n', '\n')
  let output = ''
  let inputLength = currentInputLength

  for (const character of input) {
    if (character === '\r' || character === '\n') {
      output += '\r\n'
      inputLength = 0
    } else if (character === '\b' || character === '\u007f') {
      if (inputLength > 0) {
        output += '\b \b'
        inputLength -= 1
      }
    } else if (character === '\t' || character >= ' ') {
      output += character
      inputLength += 1
    }
  }

  return { output, inputLength }
}

type ConnectionStatus = 'connecting' | 'open' | 'closed'
type CopyStatus = {
  outcome: 'success' | 'failure'
  nonce: number
  dismiss: () => void
}
type CopySelection = {
  bufferType: IBuffer['type']
  startMarker: IMarker
  endMarker?: IMarker
  startColumn: number
  endColumn: number
  text: string
}
const COPY_SUCCESS_HINT_MS = 2000
let copyToastStack: { element: HTMLDivElement, users: number } | undefined

function CopyToast({ status, message }: { status: CopyStatus, message: string }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (!copyToastStack) {
      const element = document.createElement('div')
      element.className = `${Classes.TOAST_CONTAINER} ${Classes.TOAST_CONTAINER}-bottom ${Classes.TOAST_CONTAINER}-in-portal`
      // The appended toast enters below its older siblings, not across their text.
      element.style.flexDirection = 'column'
      element.dataset.terminalCopyToastContainer = ''
      document.body.appendChild(element)
      copyToastStack = { element, users: 0 }
    }
    const stack = copyToastStack
    stack.users++
    setContainer(stack.element)
    return () => {
      if (--stack.users === 0) {
        stack.element.remove()
        copyToastStack = undefined
      }
    }
  }, [])

  const success = status.outcome === 'success'
  return container && createPortal(
    <CopyToastGate
      key={status.nonce}
      ref={playCopyToastEntrance}
      onPointerDown={keepTerminalFocus}
      onMouseDown={keepTerminalFocus}
    >
      <Toast
        ref={removeToastTabStop}
        intent={success ? Intent.SUCCESS : Intent.DANGER}
        timeout={success ? COPY_SUCCESS_HINT_MS : 0}
        isCloseButtonShown={false}
        message={message}
        onDismiss={status.dismiss}
      />
    </CopyToastGate>,
    container,
  )
}

export const Terminal: React.FC<TerminalViewProps> = ({
  url,
  host,
  port,
  id,
  onExit,
  localEcho = false,
  onPtyResize,
  onSession,
}) => {
  const { t } = useTranslation('translations', { keyPrefix: 'terminal' })
  const [reconnectNonce, setReconnectNonce] = useState(0)
  const [status, setStatus] = useState<ConnectionStatus>('connecting')
  const [copyStatus, setCopyStatus] = useState<CopyStatus | null>(null)
  const copyNonce = useRef(0)
  const scopeId = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const readRetainedTextRef = useRef<(() => string) | null>(null)
  const onPtyResizeRef = useRef(onPtyResize)
  onPtyResizeRef.current = onPtyResize
  const onSessionRef = useRef(onSession)
  onSessionRef.current = onSession

  const wsUrl = useMemo(
    () => resolveChallengeWsUrl({ url, host, port }, window.location.protocol),
    [url, host, port],
  )

  const retry = useCallback(() => {
    setStatus('connecting')
    setReconnectNonce((value) => value + 1)
  }, [])

  const downloadRetainedText = useCallback(() => {
    const readRetainedText = readRetainedTextRef.current
    if (!readRetainedText || typeof URL.createObjectURL !== 'function') {
      return
    }
    const blob = new Blob([readRetainedText()], { type: 'text/plain;charset=utf-8' })
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = 'terminal.txt'
    document.body.appendChild(link)
    link.click()
    link.remove()
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl)
    }
  }, [])

  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }

    setStatus('connecting')
    setCopyStatus(null)

    const xterm = new XTerm({
      cursorBlink: true,
      scrollback: 1000,
      tabStopWidth: 8,
      convertEol: true,
    })
    const fitAddon = new FitAddon()
    xterm.loadAddon(fitAddon)
    xterm.open(container)
    const terminalElement = xterm.element!
    // iPadOS in desktop mode also reports a Mac platform.
    const hasMultiTouchScreen = navigator.maxTouchPoints > 1
    const isMac = navigator.platform.startsWith('Mac') && !hasMultiTouchScreen
    let active = true
    let copySelection: CopySelection | undefined
    const releaseCopySelection = () => {
      const selection = copySelection
      copySelection = undefined
      selection?.startMarker.dispose()
      selection?.endMarker?.dispose()
    }
    const clearCopyStatus = () => {
      if (copySelection) {
        releaseCopySelection()
        setCopyStatus(null)
      }
    }
    const readRetainedText = () => {
      if (!active) {
        return ''
      }
      const buffer = xterm.buffer.active
      const lines: string[] = []
      for (let i = 0; i < buffer.length; i += 1) {
        lines.push(buffer.getLine(i)?.translateToString(true) ?? '')
      }
      return lines.join('\n').trimEnd()
    }
    readRetainedTextRef.current = readRetainedText
    onSessionRef.current?.({
      getVisibleText: readRetainedText,
    })

    const reportCopy = (text: string, succeeded: boolean) => {
      const position = xterm.getSelectionPosition()
      if (!position) {
        clearCopyStatus()
        return
      }

      releaseCopySelection()
      const { start, end } = position
      const buffer = xterm.buffer.active
      const cursorRow = buffer.baseY + buffer.cursorY
      // Markers follow retained lines when scrollback renumbers the range.
      const selection: CopySelection = {
        bufferType: buffer.type,
        startMarker: xterm.registerMarker(start.y - cursorRow),
        endMarker: end.y === start.y ? undefined : xterm.registerMarker(end.y - cursorRow),
        startColumn: start.x,
        endColumn: end.x,
        text,
      }
      copySelection = selection
      setCopyStatus({
        outcome: succeeded ? 'success' : 'failure',
        nonce: ++copyNonce.current,
        dismiss: () => {
          if (active && copySelection === selection) {
            clearCopyStatus()
          }
        },
      })
    }

    let callingKeyboardCopy = false
    let nativeDefaultTimer: number | undefined
    xterm.attachCustomKeyEventHandler((event) => {
      if (shouldReleaseNativePaste(event)) {
        return false
      }
      const shortcut = getCopyShortcut(event, isMac)
      if (!shortcut) {
        return true
      }
      const text = xterm.hasSelection() ? xterm.getSelection() : ''
      if (!text) {
        if (shortcut === 'ctrl-c') {
          return true
        }
        event.preventDefault()
        return false
      }

      callingKeyboardCopy = true
      const result = requestNativeCopy()
      callingKeyboardCopy = false
      if (result === undefined) {
        // The key's native default may still dispatch copy after the keydown listener.
        window.clearTimeout(nativeDefaultTimer)
        nativeDefaultTimer = window.setTimeout(() => { nativeDefaultTimer = undefined })
      } else {
        event.preventDefault()
        reportCopy(text, result)
      }
      return false
    })

    const pendingNativeCopies = new WeakMap<ClipboardEvent, () => void>()
    const observeNativeCopy = (event: ClipboardEvent) => {
      const data = event.clipboardData
      if (!data || callingKeyboardCopy || nativeDefaultTimer !== undefined
        || !terminalElement.contains(container.ownerDocument.activeElement) || !xterm.hasSelection()) {
        return
      }
      const text = xterm.getSelection()
      if (!text) {
        return
      }

      // Observe this event's write on the xterm root; matching pre-existing data does not count.
      const original = Object.getOwnPropertyDescriptor(data, 'setData')
      const { setData } = data
      let wroteSelection = false
      const observeWrite = function (this: DataTransfer, format: string, value: string) {
        if (this !== data || event.currentTarget !== terminalElement || format !== 'text/plain') {
          setData.call(this, format, value)
          return
        }
        const textAlreadyMatches = data.getData(format) === text
        const typesBefore = textAlreadyMatches ? data.types : undefined
        const stableTypes = typesBefore !== undefined && typesBefore === data.types
        try {
          if (!textAlreadyMatches || stableTypes) {
            setData.call(this, format, value)
            // An effective equal-text write replaces the item and refreshes the frozen types array.
            wroteSelection = value === text && (!textAlreadyMatches || typesBefore !== data.types)
            return
          }
          // Some engines return a fresh frozen types array on every read, so replacement is not observable.
          // Probe with empty text, which differs from the non-empty selection, then restore the selection.
          setData.call(this, format, value)
          setData.call(this, format, '')
          if (data.getData(format) !== '') {
            wroteSelection = false
            return
          }
          setData.call(this, format, value)
          wroteSelection = value === text && data.getData(format) === text
        } catch {
          wroteSelection = false
        }
      }
      if (!Reflect.defineProperty(data, 'setData', { configurable: true, writable: true, value: observeWrite })) {
        return
      }
      const restore = () => {
        pendingNativeCopies.delete(event)
        if (data.setData === observeWrite) {
          if (original) {
            Object.defineProperty(data, 'setData', original)
          } else {
            Reflect.deleteProperty(data, 'setData')
          }
        }
      }
      // Clean up even if propagation stops before xterm's bubble listener.
      const restoreTimer = window.setTimeout(restore)
      pendingNativeCopies.set(event, () => {
        window.clearTimeout(restoreTimer)
        restore()
        if (active && wroteSelection && event.defaultPrevented && data.getData('text/plain') === text) {
          reportCopy(text, true)
        }
      })
    }
    const afterXtermCopy = (event: ClipboardEvent) => pendingNativeCopies.get(event)?.()
    terminalElement.addEventListener('copy', observeNativeCopy, true)
    // Registered just after xterm's listener, before any later listeners on the root.
    terminalElement.addEventListener('copy', afterXtermCopy)

    const clearCopyStatusIfSelectionChanged = () => {
      const selection = copySelection
      if (!selection) {
        return
      }
      const position = xterm.getSelectionPosition()
      const { startMarker, endMarker = startMarker } = selection
      if (
        !position || xterm.buffer.active.type !== selection.bufferType
        || startMarker.isDisposed || endMarker.isDisposed
        || position.start.y !== startMarker.line || position.end.y !== endMarker.line
        || position.start.x !== selection.startColumn || position.end.x !== selection.endColumn
        || xterm.getSelection() !== selection.text
      ) {
        clearCopyStatus()
      }
    }
    const copyStatusSubscriptions = [
      // After a trim, xterm can report a change when the same retained cells are reselected.
      xterm.onSelectionChange(clearCopyStatusIfSelectionChanged),
      xterm.onWriteParsed(clearCopyStatusIfSelectionChanged),
      xterm.onResize(clearCopyStatusIfSelectionChanged),
    ]
    const ownerWindow = container.ownerDocument.defaultView
    let selectionGestureStarted = false
    const beginSelectionGesture = (event: MouseEvent) => {
      if (event.button === 0) {
        selectionGestureStarted = true
      }
    }
    const finishSelectionGesture = (event: MouseEvent) => {
      if (event.button === 0 && selectionGestureStarted) {
        selectionGestureStarted = false
        clearCopyStatusIfSelectionChanged()
      }
    }
    container.addEventListener('mousedown', beginSelectionGesture, true)
    // Run after xterm's document mouseup, even for releases outside the terminal.
    ownerWindow?.addEventListener('mouseup', finishSelectionGesture)
    let localEchoInputLength = 0
    const localEchoSubscription = localEcho
      ? xterm.onData((data) => {
        const rendered = renderLocalEcho(data, localEchoInputLength)
        localEchoInputLength = rendered.inputLength
        if (rendered.output) {
          xterm.write(rendered.output)
        }
      })
      : undefined

    const socket = new WebSocket(wsUrl)
    socket.binaryType = 'arraybuffer'
    let attachAddon: AttachAddon | undefined
    let disposed = false
    let fitFrame = 0
    let lastCols = 0
    let lastRows = 0

    const reportDimensions = () => {
      if (disposed) {
        return
      }
      if (xterm.cols === lastCols && xterm.rows === lastRows) {
        return
      }
      lastCols = xterm.cols
      lastRows = xterm.rows
      onPtyResizeRef.current?.({ cols: xterm.cols, rows: xterm.rows })
    }

    const scheduleFit = () => {
      if (fitFrame !== 0) {
        cancelAnimationFrame(fitFrame)
      }
      fitFrame = requestAnimationFrame(() => {
        fitFrame = 0
        if (disposed) {
          return
        }
        fitAddon.fit()
        reportDimensions()
      })
    }

    const observer = new ResizeObserver(() => {
      scheduleFit()
    })
    observer.observe(container)
    scheduleFit()

    socket.onopen = () => {
      if (disposed) {
        return
      }
      attachAddon = new AttachAddon(socket)
      xterm.loadAddon(attachAddon)
      setStatus('open')
      scheduleFit()
    }

    socket.onclose = () => {
      if (disposed) {
        return
      }
      xterm.options.disableStdin = true
      clearCopyStatus()
      setStatus('closed')
    }

    socket.onerror = () => {
      // Closure follows through onclose; keep status transitions there.
    }

    return () => {
      disposed = true
      active = false
      if (fitFrame !== 0) {
        cancelAnimationFrame(fitFrame)
      }
      observer.disconnect()
      window.clearTimeout(nativeDefaultTimer)
      terminalElement.removeEventListener('copy', observeNativeCopy, true)
      terminalElement.removeEventListener('copy', afterXtermCopy)
      container.removeEventListener('mousedown', beginSelectionGesture, true)
      ownerWindow?.removeEventListener('mouseup', finishSelectionGesture)
      copyStatusSubscriptions.forEach((subscription) => subscription.dispose())
      releaseCopySelection()
      localEchoSubscription?.dispose()
      attachAddon?.dispose()
      fitAddon.dispose()
      if (
        socket.readyState === WebSocket.CONNECTING ||
        socket.readyState === WebSocket.OPEN
      ) {
        socket.close()
      }
      socket.onopen = null
      socket.onclose = null
      socket.onerror = null
      socket.onmessage = null
      xterm.dispose()
      if (readRetainedTextRef.current === readRetainedText) {
        readRetainedTextRef.current = null
      }
    }
  }, [wsUrl, reconnectNonce, localEcho])

  return (
    <TerminalRoot>
      <TerminalActions>
        <TerminalDownloadButton
          type="button"
          onClick={downloadRetainedText}
          aria-describedby={scopeId}
        >
          {t('download')}
        </TerminalDownloadButton>
        <TerminalScope id={scopeId}>{t('downloadScope')}</TerminalScope>
      </TerminalActions>
      <div ref={containerRef} data-terminal-container id={id ?? 'terminal'} />
      {copyStatus && (
        <CopyToast
          status={copyStatus}
          message={t(copyStatus.outcome === 'success' ? 'copySuccessHint' : 'copyFailedHint')}
        />
      )}
      {status === 'closed' ? (
        <div role="status" aria-live="polite">
          <p>{t('disconnected')}</p>
          <button type="button" onClick={retry}>
            {t('retry')}
          </button>
          {onExit ? (
            <button type="button" onClick={onExit}>
              {t('exit')}
            </button>
          ) : null}
        </div>
      ) : null}
    </TerminalRoot>
  )
}
