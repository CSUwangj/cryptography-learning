import React, { useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react'
import { Breadcrumb, Breadcrumbs, Button, Callout, Card, H2, H3, HTMLSelect, InputGroup, Spinner, TextArea } from '@blueprintjs/core'
import styled from '@emotion/styled'
import { CombinedGraphQLErrors } from '@apollo/client'
import { useApolloClient } from '@apollo/client/react'
import { Link, Route, Switch, useHistory, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Markdown } from 'practice'
import { NotFound } from 'ui'
import {
  createBrowserLessonSession,
  lessonDefaultLocale,
  lessonDiagnosticCodes,
  type BrowserLessonSession,
  type LessonDocuments as RuntimeLessonDocuments,
  type LessonSessionState,
  type Result,
} from 'lesson_runtime'
import { hex, type AlphabetPolicyValue, type AlphabetTextValue, type CryptoValue, type Diagnostic } from 'crypto_graph'
import { RenderHost, visualizerCatalog } from '../visualizers'
import { learningColors } from '../ui/learning'
import { loadLessonDocuments, useLearningCatalog } from './data'

const LearningFrame = styled(Card)`
  border-radius: 0;
  box-sizing: border-box;
  margin: 24px auto;
  min-width: 0;
  overflow-wrap: anywhere;
  padding: 24px;
  width: 100%;

  .learning-prose {
    margin-inline: auto;
    max-width: 60rem;
  }

  .learning-editors {
    display: grid;
    gap: 12px;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    margin: 16px auto;
    max-width: 60rem;
  }

  .learning-editors label {
    display: block;
    margin-bottom: 4px;
  }

  .learning-editors textarea {
    display: block;
    resize: vertical;
  }

  .learning-editor-help {
    color: ${learningColors.mutedText};
    font-size: 0.875rem;
    grid-column: 1 / -1;
  }

  .learning-editor-help summary {
    cursor: pointer;
    width: fit-content;
  }

  .learning-editor-help p {
    margin: 4px 0 0;
  }

  .learning-classical-result {
    margin-inline: auto;
    max-width: 60rem;
  }

  .learning-trace {
    border: 1px solid ${learningColors.border};
    border-radius: 4px;
    box-sizing: border-box;
    margin-block: 16px;
    min-width: 0;
    overflow-x: auto;
    padding: 12px;
    width: 100%;
  }

  @media (max-width: 520px) {
    margin-block: 0;
    padding: 16px;
  }
`

export const PageFrame: React.FC<PropsWithChildren> = ({ children }) => (
  <LearningFrame data-learning-page>{children}</LearningFrame>
)

type LessonRoute = { lessonId: string }
type LoadState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error', diagnostics: readonly Diagnostic[] }
  | { status: 'ready', state: LessonSessionState, entering?: true, diagnostics?: readonly Diagnostic[] }

const diagnostic = (message: string): Diagnostic => ({
  code: 'lesson.load-failed',
  message,
  path: '',
  details: {},
})

const hexValue = (value: CryptoValue): string => {
  const byteValue = value as Extract<CryptoValue, { bytes: Uint8Array } | { words: Uint8Array }>
  return 'words' in byteValue ? `0x${[...byteValue.words].map((byte) => byte.toString(16).padStart(2, '0')).join('')}` : hex(byteValue)
}

const valueText = (value: CryptoValue): string =>
  'symbol' in value
    ? `${value.symbol} (${value.type.family}<${value.type.mapping}>)`
    : 'symbols' in value
      ? `${value.symbols.join('')} (${value.type.family}${'mapping' in value.type ? `<${value.type.mapping}>` : ''})`
      : 'value' in value
        ? `${value.value} (${value.type.family})`
        : `${hexValue(value)} (${value.type.family}<${(value.type as { size: number }).size}>)`

// `encoding` matters only for the bits/bytes/words fallback: `hex-block` (unlike `hex`) rejects
// a `0x` prefix, so redisplaying a decoded value with one would make every subsequent edit to an
// already-valid field fail that field's own validation on the very next keystroke.
export const inputText = (value: CryptoValue | string, encoding: string): string =>
  typeof value === 'string'
    ? value
    : 'symbol' in value
      ? value.symbol
      : 'symbols' in value
        ? value.symbols.join('')
        : 'value' in value
          ? String(value.value)
          : encoding === 'hex-block' ? hexValue(value).slice(2) : hexValue(value)

const diagnosticText = (value: Diagnostic, t: TFunction<'translations'>): string =>
  `${value.code}: ${lessonDiagnosticCodes.has(value.code) ? t(`learning.runtime.${value.code}`, { defaultValue: value.message }) : value.message}${value.path ? ` (${value.path})` : ''}${value.span ? ` ${t('learning.diagnosticLocation', { file: value.span.file, line: value.span.line, column: value.span.column })}` : ''}`

const classicalCipherData = (
  step: BrowserLessonSession['lesson']['steps'][number],
  lesson: BrowserLessonSession['lesson'],
  state: LessonSessionState,
) => {
  if (step.visualizer?.id !== 'classical-cipher@1' || !step.execute) return undefined
  const value = (binding: unknown): CryptoValue | undefined => {
    if (typeof binding !== 'object' || binding === null) return undefined
    const reference = binding as { input?: unknown, step?: unknown, output?: unknown, constant?: unknown }
    const input = typeof reference.input === 'string' ? state.inputs[reference.input] : undefined
    const sourceStep = lesson.steps.find((candidate) => candidate.id === reference.step)
    const sourceGraph = sourceStep?.execute && lesson.graphs[sourceStep.execute.graph]
    const output = typeof reference.step === 'string' && typeof reference.output === 'string'
      ? state.snapshots[reference.step]?.outputs[sourceGraph?.outputAliases?.[reference.output] ?? reference.output]
      : undefined
    const resolved = input ?? output ?? (typeof reference.constant === 'string' ? lesson.constants[reference.constant] : undefined)
    return typeof resolved === 'string' ? undefined : resolved
  }
  const outputBinding = step.visualizer.bindings?.ciphertext as { step?: string, output?: string } | undefined
  const outputStep = lesson.graphs[step.execute.graph]?.graph.schema === 2
    ? lesson.steps.find((candidate) => candidate.id === outputBinding?.step) ?? step : step
  const execution = outputStep.execute
  const compiledGraph = execution && lesson.graphs[execution.graph]
  const captured = state.snapshots[outputStep.id] || (outputStep.id === step.id && step.classicalEdit)
    ? state.classicalResults[outputStep.id] : undefined
  const snapshot = captured?.snapshot ?? state.snapshots[outputStep.id]
  const graph = captured?.graph ?? compiledGraph?.graph
  const outputPath = outputBinding?.output && (compiledGraph?.outputAliases?.[outputBinding.output] ?? outputBinding.output)
  const node = graph?.nodes.find((candidate) => `${candidate.id}.text` === outputPath)
  const operand = (name: string): CryptoValue | undefined => {
    const port = node?.inputs?.[name]
    if (!port) return undefined
    const path = `${port.node}.${port.port}`
    const event = snapshot?.trace.find((item) => item.path === path)
    return captured?.inputs[path] ?? (event && 'value' in event ? event.value : undefined)
  }
  const plaintext = (graph?.schema === 2 ? operand('text') : undefined) ?? value(step.visualizer.bindings?.plaintext)
  const ciphertext = (outputBinding?.step === outputStep.id && outputPath ? snapshot?.outputs[outputPath] : undefined)
    ?? value(step.visualizer.bindings?.ciphertext)
  const policy = (graph?.schema === 2 ? operand('policy') : undefined) ?? value(step.visualizer.bindings?.policy)
  if (plaintext?.type.family !== 'alphabet-text' || ciphertext?.type.family !== 'alphabet-text' || policy?.type.family !== 'alphabet-policy') return undefined
  const input = plaintext as AlphabetTextValue
  const output = ciphertext as AlphabetTextValue
  const mapping = graph?.alphabetMappings?.find((item) => item.id === input.type.mapping)
  const key = node?.operation === 'classical.vigenere@1' ? operand('key') : undefined
  const a = node?.operation === 'classical.affine@1' ? operand('a') : undefined
  const b = node?.operation === 'classical.affine@1' ? operand('b') : undefined
  const directionPort = node?.operation === 'classical.caesar@1' ? node.inputs?.shift
    : node?.operation === 'classical.vigenere@1' ? node.inputs?.direction : undefined
  const directionBinding = directionPort && execution?.bindings[`${directionPort.node}.${directionPort.port}`]
  const directionValue = operand(node?.operation === 'classical.caesar@1' ? 'shift' : 'direction')
    ?? (directionBinding && value(directionBinding))
  const shiftInput = outputStep.id === step.id && directionBinding && 'input' in directionBinding
    && (!step.classicalEdit || step.inputs?.some(({ input: id }) => id === directionBinding.input))
    ? directionBinding.input : undefined
  const motionDirection = directionValue && 'value' in directionValue
    ? directionValue.value === 'decrypt' || (typeof directionValue.value === 'number' && directionValue.value < 0) ? -1 as const : 1 as const
    : undefined
  return mapping && input.type.mapping === output.type.mapping
    ? { input, output, mapping, policy: policy as AlphabetPolicyValue, motionDirection,
      direct: graph?.schema === 2 && node?.operation !== 'classical.caesar@1',
      vigenereKey: key?.type.family === 'alphabet-text' ? key as AlphabetTextValue : undefined,
      affine: a && 'value' in a && typeof a.value === 'number' && b && 'value' in b && typeof b.value === 'number'
        ? { a: a.value, b: b.value } : undefined,
      caesar: graph?.schema === 2 && node?.operation === 'classical.caesar@1'
        && directionValue && 'value' in directionValue && typeof directionValue.value === 'number'
        ? { shift: directionValue.value, input: shiftInput }
        : undefined }
    : undefined
}

const displayCodePoints = (draft: string): string => draft.replaceAll('\\', '\\\\').replaceAll('\r', '\\r')
const readCodePoints = (display: string): string => display.replace(/\\[\\r]/g, (escape) => escape === '\\r' ? '\r' : '\\')

const CodePointEditor: React.FC<{
  id: string
  draft: string
  label: string
  error?: string
  onDraft: (draft: string) => void
}> = ({ id, draft, label, error, onDraft }) => {
  const [display, setDisplay] = useState(() => displayCodePoints(draft))
  const update = (next: string) => {
    setDisplay(next)
    onDraft(readCodePoints(next))
  }
  return <div>
    <label htmlFor={id}>{label}</label>
    <TextArea
      id={id}
      fill
      value={readCodePoints(display) === draft ? display : displayCodePoints(draft)}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
      onChange={(event) => update(event.target.value)}
      onPaste={(event) => {
        event.preventDefault()
        const field = event.currentTarget
        const before = displayCodePoints(readCodePoints(field.value.slice(0, field.selectionStart)))
        const pasted = displayCodePoints(event.clipboardData.getData('text/plain'))
        const after = displayCodePoints(readCodePoints(field.value.slice(field.selectionEnd)))
        const next = before + pasted + after
        field.setRangeText(next, 0, field.value.length)
        const cursor = before.length + pasted.length
        field.setSelectionRange(cursor, cursor)
        update(next)
      }}
      rows={1}
    />
    {error && <Callout id={`${id}-error`} intent="danger" role="status">{error}</Callout>}
  </div>
}

const LessonCatalog: React.FC = () => {
  const { i18n, t } = useTranslation()
  const catalog = useLearningCatalog()
  if (catalog.loading) return <Spinner aria-label={t('learning.loadingCatalog')} />
  if (catalog.error) return <Callout intent="danger">{t('learning.catalogError')}</Callout>
  return <div className="learning-prose">
    <H2>{t('learning.title')}</H2>
    {catalog.categories?.map((category) => {
      const name = category.names.find((item) => item.language === i18n.language)?.text
        ?? category.names.find((item) => item.language === 'en-US')?.text
        ?? category.id
      return <section key={category.id}>
        <H3>{name}</H3>
        <ul>{category.lessons.map((lesson) => <li key={lesson.id}><Link to={`/learning/${lesson.id}`}>{lesson.title?.trim() || `${t('learning.titleUnavailable')} (${lesson.id})`}</Link></li>)}</ul>
      </section>
    })}
  </div>
}

const PreviousResultNotice: React.FC<{ immediate: boolean }> = ({ immediate }) => {
  const { t } = useTranslation()
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    if (immediate) return
    const timer = window.setTimeout(() => setElapsed(true), 1000)
    return () => window.clearTimeout(timer)
  }, [immediate])
  return immediate || elapsed ? <Callout intent="warning" role="status">{t('learning.previousResult')}</Callout> : null
}

const LessonView: React.FC<LessonRoute> = ({ lessonId }) => {
  const { i18n, t } = useTranslation()
  const language = i18n.language
  const history = useHistory()
  const location = useLocation()
  const requestedStep = new URLSearchParams(location.search).get('step')
  const catalog = useLearningCatalog()
  const catalogLesson = catalog.categories?.flatMap((category) => category.lessons).find((lesson) => lesson.id === lessonId)
  const client = useApolloClient()
  const session = useRef<BrowserLessonSession | null>(null)
  const terminalRequest = useRef<Promise<Result<LessonSessionState>>>(undefined)
  const [documents, setDocuments] = useState<{ language: string, value: RuntimeLessonDocuments }>()
  const appliedDocuments = useRef<typeof documents>(undefined)
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [editRevision, setEditRevision] = useState(0)
  const [visualizerSurface, setVisualizerSurface] = useState<HTMLDivElement | null>(null)
  const [visualizerDimensions, setVisualizerDimensions] = useState({ width: 0, height: 0 })
  const [reducedMotion, setReducedMotion] = useState(false)
  const restoreCaesarFocus = useRef(false)

  useEffect(() => {
    if (load.status !== 'ready' || !restoreCaesarFocus.current) return
    const control = visualizerSurface?.querySelector<HTMLElement>('[data-caesar-control] [role="slider"]')
    if (control) {
      control.focus()
      restoreCaesarFocus.current = false
    }
  }, [load, visualizerSurface])

  useEffect(() => {
    if (!visualizerSurface || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setVisualizerDimensions({
      width: Math.round(entry.contentRect.width),
      height: Math.round(entry.contentRect.height),
    }))
    observer.observe(visualizerSurface)
    return () => observer.disconnect()
  }, [visualizerSurface])

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!query) return
    const update = () => setReducedMotion(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    let disposed = false
    const loadDocuments = async () => {
      try {
        const selected = await loadLessonDocuments(client, lessonId, language)
        if (disposed || i18n.language !== language) return
        if (!selected) {
          setLoad({ status: 'error', diagnostics: [diagnostic(t('learning.loadError'))] })
          return
        }
        const fallback = lessonDefaultLocale(selected.lesson)
        const locales = selected.locale === null ? {} : { [language]: selected.locale }
        if (fallback && (selected.locale === null || fallback !== language)) {
          const fallbackDocuments = await loadLessonDocuments(client, lessonId, fallback)
          if (disposed || i18n.language !== language) return
          if (fallbackDocuments?.locale == null) {
            setLoad({ status: 'error', diagnostics: [diagnostic(t('learning.missingDefaultLocale'))] })
            return
          }
          locales[fallback] = fallbackDocuments.locale
        }
        setDocuments({ language, value: { lesson: selected.lesson, locales } })
      } catch (error) {
        if (!disposed && i18n.language === language) setLoad(CombinedGraphQLErrors.is(error) && error.errors.some(({ extensions }) =>
          typeof extensions?.code === 'string' && extensions.code.endsWith(' not found'))
          ? { status: 'not-found' }
          : { status: 'error', diagnostics: [diagnostic(t('learning.loadError'))] })
      }
    }
    void loadDocuments()
    return () => { disposed = true }
  }, [client, i18n, language, lessonId, t])

  useLayoutEffect(() => {
    if (history.location !== location) return
    if (documents?.language !== language) {
      // A history entry can change while the new locale is still loading.
      setLoad((previous) => previous.status === 'ready'
        && previous.state.stepId !== (requestedStep ?? session.current?.lesson.steps[0].id)
        ? { status: 'loading' } : previous)
      return
    }
    if (appliedDocuments.current !== documents) {
      if (session.current) {
        const updated = session.current.updateDocuments(documents.value, language, t, visualizerCatalog)
        if (!updated.ok) {
          setLoad({ status: 'error', diagnostics: updated.diagnostics })
          return
        }
      } else {
        const created = createBrowserLessonSession(documents.value, language, t, visualizerCatalog)
        if (!created.ok) {
          setLoad({ status: 'error', diagnostics: created.diagnostics })
          return
        }
        session.current = created.value
      }
      appliedDocuments.current = documents
    }
    const current = session.current!
    const index = requestedStep === null ? 0 : current.lesson.steps.findIndex(({ id }) => id === requestedStep)
    if (index < 0) {
      const query = new URLSearchParams(location.search)
      query.delete('step')
      history.replace({ pathname: location.pathname, search: query.toString(), hash: location.hash })
      return
    }
    let disposed = false
    terminalRequest.current = undefined
    const pending = current.openStep(index)
    setLoad((previous) => previous.status === 'ready'
      ? { status: 'ready', state: current.state(), entering: true } : { status: 'loading' })
    void pending.then((entered) => {
      if (disposed || i18n.language !== language || history.location !== location) return
      const diagnostics = entered.ok ? undefined : entered.diagnostics.filter(({ code }) => code !== 'lesson.execution-cancelled')
      setLoad({ status: 'ready', state: current.state(), diagnostics })
    })
    return () => { disposed = true }
  }, [documents, history, i18n, language, location, requestedStep, t])

  useEffect(() => () => {
    session.current?.dispose()
    session.current = null
    appliedDocuments.current = undefined
  }, [])

  if (load.status === 'loading') return <Spinner aria-label={t('learning.loadingLesson')} />
  if (load.status === 'not-found') return <NotFound />
  if (load.status === 'error') return <Callout intent="danger">{load.diagnostics.map((item, index) => <p key={`${item.code}-${item.path}-${index}`}>{diagnosticText(item, t)}</p>)}</Callout>

  const current = session.current!
  const state = load.state
  const step = current.lesson.steps[state.stepIndex]
  const lastStep = state.stepIndex === current.lesson.steps.length - 1
  const scheduleStep = step.overlay && current.lesson.steps.find((candidate) => candidate.id === step.overlay!.step)
  const scheduleComparison = step.overlay && state.comparisons[step.overlay.step]
  const scheduleExecution = step.overlay && (state.snapshots[step.overlay.step] ?? scheduleComparison?.executions.baseline)
  const scheduleGraph = scheduleStep?.visualizer?.compare?.graph ?? scheduleStep?.execute?.graph
  const locale = current.lesson.locales[state.locale]
  const refresh = (state = current.state(), diagnostics?: readonly Diagnostic[]) => setLoad((previous) => ({
    status: 'ready', state, diagnostics, entering: previous.status === 'ready' ? previous.entering : undefined,
  }))
  const checkResult = state.checkResults[step.id]
  const acceptedDiagnostic = state.acceptedDiagnostics[step.id]
  const executionDiagnostic = state.executionDiagnostics[step.id]
  const retryableExecution = step.execute && !step.visualizer?.compare &&
    (executionDiagnostic?.code === 'execution.timeout' || executionDiagnostic?.code === 'execution.worker-error')
  const terminalAction = lastStep && (
    (step.visualizer?.compare && !state.comparisons[step.id] && 'learning.runComparison') ||
    (retryableExecution && 'learning.retryExecution') ||
    (!step.execute && step.check?.kind === 'equal' && !checkResult && 'learning.check')
  )
  const captured = step.classicalEdit ? state.classicalResults[step.id] : undefined
  const shownExecution = state.snapshots[step.id] ?? captured?.snapshot
  const previousResult = Boolean(captured && !state.snapshots[step.id])
  const cipher = classicalCipherData(step, current.lesson, state)
  const caesarInput = previousResult ? undefined : cipher?.caesar?.input
  const isCurrentView = () => session.current === current && history.location === location && i18n.language === language
  const publishResult = (result: Result<LessonSessionState>) => {
    if (!isCurrentView()) return
    if (result.ok) refresh()
    else {
      const diagnostics = result.diagnostics.filter(({ code }) => code !== 'lesson.execution-cancelled')
      if (diagnostics.length) refresh(current.state(), diagnostics)
    }
  }
  const activateTerminalAction = async () => {
    if (!terminalAction || !isCurrentView() || load.entering || terminalRequest.current) return
    const pending = current.runStepAction(step.id, { retryExecution: terminalAction === 'learning.retryExecution' })
    terminalRequest.current = pending
    setLoad({ ...load, entering: true })
    const result = await pending
    if (terminalRequest.current !== pending) return
    terminalRequest.current = undefined
    if (!isCurrentView()) return
    setLoad((previous) => previous.status === 'ready' ? { ...previous, entering: undefined } : previous)
    publishResult(result)
  }
  const executeEdit = () => {
    const pending = current.enter()
    setEditRevision((revision) => revision + 1)
    refresh()
    void pending.then(publishResult)
  }
  const navigate = async (offset: -1 | 1) => {
    if (!isCurrentView() || (offset === 1 && load.entering)) return
    const pending = offset === 1 && !load.diagnostics?.length ? current.finishBeforeNext() : undefined
    if (pending) {
      const result = await pending
      if (!isCurrentView()) return
      if (result) return publishResult(result)
    }
    const query = new URLSearchParams(location.search)
    query.set('step', current.lesson.steps[state.stepIndex + offset].id)
    history.push({ pathname: location.pathname, search: query.toString(), hash: location.hash })
  }
  const alphabet = step.classicalEdit?.alphabet
  const alphabetDiagnostic = state.alphabetDiagnostics[step.id]
  const showPreviousResultImmediately = previousResult && Boolean(alphabetDiagnostic || acceptedDiagnostic || executionDiagnostic ||
    step.inputs?.some(({ input }) => state.inputDiagnostics[input]))
  const alphabetDraft = state.alphabetDrafts[step.id] ?? (alphabet && step.execute
    ? current.lesson.graphs[step.execute.graph].graph.alphabetMappings?.find(({ id }) => id === alphabet.mapping)?.symbols.join('')
    : undefined)
  const fieldDiagnostic = (diagnostic: Diagnostic) => lessonDiagnosticCodes.has(diagnostic.code)
    ? t(`learning.runtime.${diagnostic.code}`, { defaultValue: diagnostic.message }) : diagnostic.message

  const title = catalogLesson?.title?.trim() || `${t('learning.titleUnavailable')} (${lessonId})`
  const category = catalog.categories?.find((item) => item.lessons.some((lesson) => lesson.id === lessonId))
  const categoryName = category?.names.find((item) => item.language === i18n.language)?.text
    ?? category?.names.find((item) => item.language === 'en-US')?.text
    ?? category?.id

  return <>
    <nav className="learning-prose" aria-label={t('learning.breadcrumb')}>
      <Breadcrumbs
        items={[
          { text: t('learning.backToCatalog'), href: '/learning', onClick: (event) => {
            if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
              event.preventDefault()
              history.push('/learning')
            }
          } },
          ...(categoryName ? [{ text: categoryName }] : []),
          { text: title },
        ]}
        currentBreadcrumbRenderer={(props) => <span aria-current="page"><Breadcrumb {...props} current /></span>}
      />
    </nav>
    <div className="learning-prose">
      <H2>{locale.title}</H2>
      <p>{locale.summary}</p>
      {step.prose && <Markdown key={step.id} source={locale.texts[step.prose] ?? ''} lessonId={lessonId} />}
    </div>
    {step.bitFlip && state.bitFlips[step.id] && <fieldset>
      <legend>{t('learning.oneBitChange')}</legend>
      <label htmlFor={`${step.id}-source`}>{t('learning.changeSource')}</label>{' '}
      <select id={`${step.id}-source`} value={state.bitFlips[step.id].input} onChange={(event) => {
        current.setBitFlip(step.id, event.target.value, 0)
        refresh()
      }}>
        {step.bitFlip.map((option) => <option key={option.input} value={option.input}>{locale.texts[option.prompt]}</option>)}
      </select>
      {' '}<label htmlFor={`${step.id}-bit`}>{t('learning.flipBit')}</label>{' '}
      <select id={`${step.id}-bit`} value={state.bitFlips[step.id].bit} onChange={(event) => {
        current.setBitFlip(step.id, state.bitFlips[step.id].input, Number(event.target.value))
        refresh()
      }}>
        {Array.from({ length: (() => {
          const type = current.lesson.inputs[state.bitFlips[step.id].input].type
          return type.family === 'bits' && typeof type.size === 'number' ? type.size : 0
        })() }, (_, bit) => <option key={bit} value={bit}>{bit}</option>)}
      </select>
      <dl>{step.bitFlip.map((option) => <React.Fragment key={option.input}>
        <dt>{locale.texts[option.prompt]} — {t('learning.baselineChanged')}</dt>
        <dd>{inputText(state.inputs[option.input], current.lesson.inputs[option.input].encoding)} / {inputText(state.inputs[option.changed], current.lesson.inputs[option.changed].encoding)}</dd>
      </React.Fragment>)}</dl>
    </fieldset>}
    {(alphabet || step.inputs?.length) ? <div className={step.classicalEdit ? 'learning-editors' : undefined}>
      {alphabet && <CodePointEditor
        key={step.id}
        id="lesson-base-alphabet"
        draft={alphabetDraft ?? ''}
        label={locale.texts[alphabet.prompt]}
        error={alphabetDiagnostic && fieldDiagnostic(alphabetDiagnostic)}
        onDraft={(draft) => { current.setAlphabet(draft); executeEdit() }}
      />}
      {step.inputs?.map((input) => {
        const raw = state.inputs[input.input]
        const value = (step.classicalEdit ? state.inputDrafts[input.input] : undefined)
          ?? inputText(raw, current.lesson.inputs[input.input]?.encoding ?? 'hex')
        const error = state.inputDiagnostics[input.input]
        const id = `lesson-editor-${input.input}`
        const props = {
          id,
          value,
          'aria-invalid': error ? true : undefined,
          'aria-describedby': error ? `${id}-error` : undefined,
        }
        const setInput = (next: string) => {
          current.setInput(input.input, next)
          if (step.classicalEdit) executeEdit()
          else refresh()
        }
        if (step.classicalEdit && (input.type.family === 'alphabet-text' || input.type.family === 'text')) {
          return <CodePointEditor
            key={`${step.id}:${input.input}`}
            id={id}
            draft={value}
            label={locale.texts[input.prompt]}
            error={error && fieldDiagnostic(error)}
            onDraft={setInput}
          />
        }
        const Select = step.classicalEdit ? HTMLSelect : 'select'
        const control = input.type.family === 'alphabet-policy' || input.type.family === 'alphabet-direction'
          ? <Select {...props} {...(step.classicalEdit ? { fill: true } : {})} onChange={(event) => setInput(event.target.value)}>
            {input.type.family === 'alphabet-policy'
              ? <>
                <option value="preserve">{t('learning.policy.preserve')}</option>
                <option value="strict">{t('learning.policy.strict')}</option>
              </>
              : <>
                <option value="encrypt">{t('learning.direction.encrypt')}</option>
                <option value="decrypt">{t('learning.direction.decrypt')}</option>
              </>}
          </Select>
          : <InputGroup
            {...props}
            inputMode={!step.classicalEdit && input.type.family === 'integer' ? 'numeric' : undefined}
            onChange={(event) => setInput(event.target.value)}
          />
        const feedback = error && <Callout id={`${id}-error`} intent="danger" role="status">{fieldDiagnostic(error)}</Callout>
        return step.classicalEdit ? <div key={input.input}>
          <label htmlFor={id}>{locale.texts[input.prompt]}</label>
          {control}
          {feedback}
        </div> : <label key={input.input}>
          <p>{locale.texts[input.prompt]}</p>
          {control}
          {feedback}
        </label>
      })}
      {step.classicalEdit && (alphabet || step.inputs?.some(({ type }) => type.family === 'alphabet-text' || type.family === 'text')) && <details className="learning-editor-help">
        <summary>{t('learning.codePointInputHelp')}</summary>
        <p>{t('learning.codePointInputHint')}</p>
      </details>}
    </div> : null}
    {previousResult && <PreviousResultNotice
      key={`${lessonId}:${state.stepIndex}:${editRevision}:${showPreviousResultImmediately}`}
      immediate={showPreviousResultImmediately}
    />}
    {step.execute && shownExecution && <table className={step.classicalEdit ? 'learning-classical-result' : undefined}>
      <caption>{t('learning.outputs')}</caption>
      <thead><tr><th>{t('learning.output')}</th><th>{t('learning.value')}</th></tr></thead>
      <tbody>{Object.entries(shownExecution.outputs).map(([name, value]) => <tr key={name}><th>{name}</th><td>{valueText(value)}</td></tr>)}</tbody>
    </table>}
    {(step.visualizer || step.execute) && (state.comparisons[step.id] || shownExecution) && <div className={step.classicalEdit ? 'learning-trace learning-classical-result' : 'learning-trace'} ref={setVisualizerSurface}>
      <RenderHost
        comparison={state.comparisons[step.id]}
        dimensions={visualizerDimensions}
        execution={shownExecution}
        allSnapshots={state.snapshots}
        executionBindings={step.execute?.bindings}
        executionIdentity={state.executionIdentities[step.id] ?? captured?.identity ?? step.id}
        invocation={step.visualizer}
        presentation={step.presentation}
        compiledGraph={step.visualizer?.compare ? current.lesson.graphs[step.visualizer.compare.graph] : step.execute ? current.lesson.graphs[step.execute.graph] : undefined}
        overlay={step.overlay && scheduleGraph && scheduleExecution ? {
          anchors: step.overlay.anchors,
          execution: scheduleExecution,
          graph: current.lesson.graphs[scheduleGraph],
          presentation: scheduleStep?.presentation,
          comparison: scheduleComparison || undefined,
          avalancheSources: scheduleStep?.visualizer?.compare?.sources,
        } : undefined}
        lessonTexts={locale.texts}
        reducedMotion={reducedMotion}
        classicalCipher={cipher && {
          input: cipher.input,
          output: cipher.output,
          mapping: cipher.mapping,
          motionDirection: cipher.motionDirection,
          direct: cipher.direct,
          vigenereKey: cipher.vigenereKey,
          affine: cipher.affine,
          caesar: cipher.caesar && {
            shift: cipher.caesar.shift,
            onCommit: caesarInput ? (shift) => {
              restoreCaesarFocus.current = visualizerSurface?.contains(document.activeElement) ?? false
              const changed = current.setInput(caesarInput, String(shift))
              if (!changed.ok) { refresh(); return }
              if (step.classicalEdit) executeEdit()
              else void current.enter().then(publishResult)
            } : undefined,
          },
          policy: cipher.policy,
          policyLabel: t(`learning.policy.${cipher.policy.value}`),
        }}
      />
    </div>}
    {acceptedDiagnostic && <Callout intent="primary">{diagnosticText(acceptedDiagnostic, t)}</Callout>}
    {executionDiagnostic && <Callout intent="danger">{diagnosticText(executionDiagnostic, t)}</Callout>}
    {!!load.diagnostics?.length && <Callout intent="danger">{load.diagnostics.map((item, index) =>
      <p key={`${item.code}-${item.path}-${index}`}>{diagnosticText(item, t)}</p>)}</Callout>}
    {step.check?.kind === 'choice' && <fieldset>
      <legend>{t('learning.check')}</legend>
      {step.check.options.map((option) => <Button
        key={option.id}
        active={checkResult?.kind === 'choice' && checkResult.selected === option.id}
        onClick={() => {
          const result = current.selectChoice(option.id)
          if (result.ok) refresh(result.value)
          else setLoad({ status: 'error', diagnostics: result.diagnostics })
        }}
      >{locale.texts[option.label]}</Button>)}
    </fieldset>}
    {checkResult && <Callout intent={checkResult.kind === 'equal' ? (checkResult.matched ? 'success' : 'warning') : (checkResult.correct ? 'success' : 'warning')}>
      {locale.texts[checkResult.feedback]}
    </Callout>}
    {(!step.classicalEdit || current.lesson.steps.length > 1) && <p>
      <Button disabled={state.stepIndex === 0} onClick={() => void navigate(-1)}>{t('learning.previous')}</Button>
      <Button disabled={lastStep} aria-disabled={!lastStep && load.entering} onClick={() => void navigate(1)}>{t('learning.next')}</Button>
      {terminalAction && <Button disabled={load.entering} onClick={() => void activateTerminalAction()}>
        {t(terminalAction)}
      </Button>}
    </p>}
  </>
}

export const LearningPage: React.FC = () => {
  const { t } = useTranslation()
  useEffect(() => {
    const title = document.title
    document.title = t('nav.learning')
    return () => { document.title = title }
  }, [t])
  return <PageFrame>
    <Switch>
      <Route exact path="/learning/:lessonId" render={({ match: { params: { lessonId } } }) =>
        <LessonView key={lessonId} lessonId={lessonId} />} />
      <Route exact path="/learning" component={LessonCatalog} />
    </Switch>
  </PageFrame>
}
