import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'
import { OverlaysProvider } from '@blueprintjs/core'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { of } from 'rxjs'
import { parse, stringify } from 'yaml'
import { i18n } from '../app'
import { executeWorkerRequest, type WorkerRequest } from '../crypto_graph'
import { validateLessonDocuments, type LessonDocuments } from '../lesson_runtime'
import { visualizerCatalog } from '../visualizers'
import { caesarV2Documents } from '../../demos/caesarLesson'
import { classicalV2Documents } from '../../demos/classicalV2Lessons'
import { genericComparisonDocuments } from '../../demos/genericComparisonLesson'
import { LearningPage } from './index'

class LocalWorker extends EventTarget {
  postMessage(request: WorkerRequest): void {
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: executeWorkerRequest(request) })))
  }
  terminate(): void {}
}

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('en-US')
})

const openLesson = async (
  documents: LessonDocuments, language = 'en-US', firstControl = language === 'en-US' ? 'Message' : '消息', worker = LocalWorker,
) => {
  vi.stubGlobal('Worker', worker)
  await i18n.changeLanguage(language)
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: documents.lesson, locale: documents.locales[operation.variables.language] ?? null } },
    })),
  })
  render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/classical-v2']}><OverlaysProvider>
    <LearningPage />
  </OverlaysProvider></MemoryRouter></ApolloProvider>)
  if (firstControl) await screen.findByLabelText(firstControl)
  else await screen.findByRole('button', { name: language === 'en-US' ? 'Next' : '下一步' })
}

it('aligns the cyclic Vigenere string key to consumed positions through real Lesson execution and RenderHost', async () => {
  await openLesson(classicalV2Documents('vigenere'))
  expect(screen.getByLabelText('Key')).toHaveValue('βγ')
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('β?δ δααγ (alphabet-text<custom>)')
  const region = screen.getByRole('region', { name: 'Classical cipher position mapping' })
  const cells = [...region.querySelectorAll('[data-mapped]')]
  expect(cells.map((cell) => within(cell as HTMLElement).getByText(/Key:|No key consumed/).textContent)).toEqual([
    'Key: β', 'No key consumed', 'Key: γ', 'No key consumed', 'Key: β', 'Key: γ', 'Key: β', 'Key: γ',
  ])
  expect(within(region).getByText('α → β')).toBeVisible()
  expect(within(region).getAllByText('Unmapped')).toHaveLength(2)
  expect(within(region).queryByRole('slider')).not.toBeInTheDocument()
  expect(region.querySelector('[aria-current]')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('α?β γδ😀α (alphabet-text<custom>)')
  await act(async () => { await i18n.changeLanguage('zh-CN') })
  const decrypted = await screen.findByRole('region', { name: '古典密码位置映射' })
  expect(within(decrypted).getAllByText('密钥：β')).toHaveLength(3)
  expect(within(decrypted).getAllByText('密钥：γ')).toHaveLength(3)
  expect(within(decrypted).getAllByText('不消耗密钥')).toHaveLength(2)
  expect(within(decrypted).getByRole('group', { name: 'β 在位置 1 映射到位置 0 的 α' })).toBeVisible()
})

it.each(['en-US', 'zh-CN'])('shows one affine formula with executed parameters and direct output mappings in %s', async (language) => {
  await openLesson(classicalV2Documents('affine'), language)
  fireEvent.click(screen.getByRole('button', { name: language === 'en-US' ? 'Next' : '下一步' }))
  await screen.findByText('😀?β δαγ😀 (alphabet-text<custom>)')
  const formula = screen.getAllByLabelText(language === 'en-US' ? 'Affine formula' : '仿射公式')
  expect(formula).toHaveLength(1)
  expect(formula[0]).toHaveTextContent('y = (a × x + b) mod 5, a = 2, b = -1')
  const region = screen.getByRole('region', { name: language === 'en-US' ? 'Classical cipher position mapping' : '古典密码位置映射' })
  expect(within(region).getAllByText('α → 😀')).toHaveLength(2)
  expect(within(region).getByRole('group', { name: language === 'en-US' ? 'β at 1 maps to β at 1' : 'β 在位置 1 映射到位置 1 的 β' })).toBeVisible()
  expect(region.querySelector('[aria-current]')).toBeNull()
  expect(within(region).queryByRole('slider')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: language === 'en-US' ? 'Previous' : '上一步' }))
  fireEvent.change(await screen.findByLabelText(language === 'en-US' ? 'Multiplier' : '乘数'), { target: { value: '-2' } })
  fireEvent.change(screen.getByLabelText(language === 'en-US' ? 'Offset' : '偏移量'), { target: { value: '1' } })
  fireEvent.click(screen.getByRole('button', { name: language === 'en-US' ? 'Next' : '下一步' }))
  await screen.findByText('β?😀 γαδβ (alphabet-text<custom>)')
  expect(screen.getByLabelText(language === 'en-US' ? 'Affine formula' : '仿射公式')).toHaveTextContent('y = (a × x + b) mod 5, a = -2, b = 1')
})

it('retains the transposition grid and incomplete cells through real v2 Lesson encryption and decryption', async () => {
  await openLesson(classicalV2Documents('transposition'))
  const next = screen.getByRole('button', { name: 'Next' })
  expect(next).toBeEnabled()
  fireEvent.click(next)
  await screen.findByText('😀B C😀 (text)')
  const grid = screen.getByRole('region', { name: 'Transposition grid' })
  expect(within(grid).getByRole('cell', { name: '0:😀' })).toBeVisible()
  expect(within(grid).getByRole('cell', { name: 'Empty cell' })).toBeVisible()
  expect(within(grid).getByText('Read order: 0:😀 → 3:B → 1:[space] → 4:C → 2:😀')).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Classical cipher position mapping' })).not.toBeInTheDocument()
  expect(next).toBeEnabled()
  fireEvent.click(next)
  await screen.findByText('😀 😀BC (text)')
  const decrypted = screen.getByRole('region', { name: 'Transposition grid' })
  expect(within(decrypted).getByRole('cell', { name: 'Empty cell' })).toBeVisible()
  expect(within(decrypted).getByText('Read order: 0:😀 → 2:[space] → 4:😀 → 1:B → 3:C')).toBeVisible()
  expect(next).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
  await screen.findByText('😀B C😀 (text)')
  expect(next).toBeEnabled()
})

it('can rerun an edited terminal comparison while Next remains disabled', async () => {
  const lesson = parse(genericComparisonDocuments.lesson)
  const [inputs, compare] = lesson.steps
  compare.inputs = inputs.inputs.splice(1, 1)
  await openLesson({ ...genericComparisonDocuments, lesson: stringify(lesson) }, 'en-US', 'Baseline data')
  const next = screen.getByRole('button', { name: 'Next' })
  fireEvent.click(next)
  await screen.findByRole('region', { name: 'Execution comparison' })
  expect(next).toBeDisabled()

  const input = screen.getByRole('textbox', { name: 'Changed data' })
  fireEvent.change(input, { target: { value: '0x0000' } })
  expect(next).toBeDisabled()
  expect(screen.queryByRole('region', { name: 'Execution comparison' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Run comparison' }))

  const summary = await screen.findByRole('table', { name: 'Comparison summary' })
  expect(within(summary).getByRole('row', { name: /data.value/ })).toHaveTextContent('0x0000')
  expect(input).toHaveValue('0x0000')
  expect(next).toBeDisabled()
})

it('recovers a failed terminal comparison without running its inactive graph execution', async () => {
  let fail = true
  class TransientWorker extends LocalWorker {
    override postMessage(request: WorkerRequest): void {
      if (!fail) return super.postMessage(request)
      fail = false
      queueMicrotask(() => this.dispatchEvent(new Event('error')))
    }
  }
  const lesson = parse(genericComparisonDocuments.lesson)
  lesson.steps[1].execute = {
    graph: 'network',
    bindings: { 'data.value': { input: 'baseline-data' }, 'key.value': { input: 'baseline-key' } },
  }
  await openLesson({ ...genericComparisonDocuments, lesson: stringify(lesson) }, 'en-US', 'Baseline data', TransientWorker)
  const next = screen.getByRole('button', { name: 'Next' })
  fireEvent.click(next)
  await screen.findByText(/execution.worker-error/)
  fireEvent.click(screen.getByRole('button', { name: 'Run comparison' }))

  await screen.findByRole('region', { name: 'Execution comparison' })
  expect(screen.queryByText(/execution.worker-error/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Retry execution' })).not.toBeInTheDocument()
  expect(screen.queryByRole('table', { name: 'Graph outputs' })).not.toBeInTheDocument()
  expect(next).toBeDisabled()
})

it('does not let a stale terminal retry interrupt the previous Step execution', async () => {
  let hold = false
  let fail = true
  let finishPrevious: (() => void) | undefined
  class DeferredWorker extends LocalWorker {
    override postMessage(request: WorkerRequest): void {
      if (!hold) return super.postMessage(request)
      if (fail) {
        fail = false
        queueMicrotask(() => this.dispatchEvent(new Event('error')))
      } else finishPrevious ??= () => super.postMessage(request)
    }
  }
  const lesson = parse(caesarV2Documents.lesson)
  lesson.steps.splice(1, 0, { id: 'earlier', execute: lesson.steps[1].execute })
  await openLesson({ ...caesarV2Documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) }, 'en-US', 'Signed shift', DeferredWorker)
  const next = screen.getByRole('button', { name: 'Next' })
  fireEvent.click(next)
  await screen.findByText('βγ😀 ? (alphabet-text<custom>)')
  fireEvent.click(next)
  const reel = await screen.findByRole('slider', { name: 'Caesar shift' })
  hold = true
  fireEvent.keyDown(reel, { key: 'ArrowDown' })
  fireEvent.keyUp(reel, { key: 'ArrowDown' })
  const retry = await screen.findByRole('button', { name: 'Retry execution' })

  fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
  fireEvent.click(retry)
  await act(async () => { finishPrevious!() })

  await screen.findByText('αβδ ? (alphabet-text<custom>)')
  expect(next).toBeEnabled()
  expect(screen.queryByRole('slider', { name: 'Caesar shift' })).not.toBeInTheDocument()
})

it('can check an edited answer on the final step while Next remains disabled', async () => {
  const lesson = parse(genericComparisonDocuments.lesson)
  const [inputs] = lesson.steps
  lesson.steps = [inputs, {
    id: 'verify',
    inputs: inputs.inputs.splice(1, 1),
    check: {
      kind: 'equal',
      actual: { input: 'changed-data' },
      expected: { input: 'baseline-data' },
      feedback: { match: 'baseline-key', mismatch: 'changed-key' },
    },
  }]
  await openLesson({ ...genericComparisonDocuments, lesson: stringify(lesson) }, 'en-US', 'Baseline data')
  const next = screen.getByRole('button', { name: 'Next' })
  fireEvent.click(next)
  await screen.findByText('Changed key')
  expect(next).toBeDisabled()

  const input = screen.getByRole('textbox', { name: 'Changed data' })
  fireEvent.change(input, { target: { value: '0x0f0f' } })
  expect(screen.queryByText('Changed key')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Check your answer' }))

  await screen.findByText('Baseline key')
  expect(input).toHaveValue('0x0f0f')
  expect(next).toBeDisabled()
})

it('keeps same-Step text editors compact and shows the code-point hint once', async () => {
  await openLesson(classicalV2Documents('caesar', true))
  expect(screen.getByRole('textbox', { name: 'Base alphabet' })).toHaveAttribute('rows', '1')
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('rows', '1')
  const help = screen.getByText('Text input help').closest('details')
  expect(help).not.toHaveAttribute('open')
  expect(screen.getAllByText(/Type \\r for a carriage return/)).toHaveLength(1)
})

it.each(['en-US', 'zh-CN'])('retains substitution in both directions with direct mappings in %s', async (language) => {
  await openLesson(classicalV2Documents('substitution'), language)
  const next = () => fireEvent.click(screen.getByRole('button', { name: language === 'en-US' ? 'Next' : '下一步' }))
  next()
  await screen.findByText('😀?γ δαβ😀 (alphabet-text<custom>)')
  const region = screen.getByRole('region', { name: language === 'en-US' ? 'Classical cipher position mapping' : '古典密码位置映射' })
  expect(within(region).getAllByText('α → 😀')).toHaveLength(2)
  expect(within(region).getAllByText(language === 'en-US' ? 'Unmapped' : '未映射')).toHaveLength(2)
  expect(region.querySelector('[aria-current]')).toBeNull()
  expect(within(region).queryByRole('slider')).not.toBeInTheDocument()
  expect(within(region).queryByText(/Key:|密钥：|mod/)).not.toBeInTheDocument()
  next()
  await screen.findByText('α?β γδ😀α (alphabet-text<custom>)')
  const decrypted = screen.getByRole('region', { name: language === 'en-US' ? 'Classical cipher position mapping' : '古典密码位置映射' })
  expect(within(decrypted).getAllByText('😀 → α')).toHaveLength(2)
  expect(decrypted.querySelector('[aria-current]')).toBeNull()
})

it('aligns the executed Vigenere key when its binding differs from the editable key', async () => {
  const documents = classicalV2Documents('vigenere')
  const lesson = parse(documents.lesson)
  lesson.constants['fixed-key'] = { type: lesson.inputs.key.type, encoding: 'text', value: 'γβ' }
  lesson.steps[1].execute.bindings['key.value'] = { constant: 'fixed-key' }
  await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
  expect(screen.getByLabelText('Key')).toHaveValue('βγ')
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('γ?γ 😀😀ββ (alphabet-text<custom>)')
  const cells = screen.getByRole('region', { name: 'Classical cipher position mapping' }).querySelectorAll('[data-mapped]')
  expect(within(cells[0] as HTMLElement).getByText('Key: γ')).toBeVisible()
  expect(within(cells[2] as HTMLElement).getByText('Key: β')).toBeVisible()
})

it('keeps Vigenere key labels with the earlier ciphertext when another Step executes the same graph', async () => {
  const documents = classicalV2Documents('vigenere')
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'α?β'
  lesson.constants['second-key'] = { type: lesson.inputs.key.type, encoding: 'text', value: 'γβ' }
  lesson.steps[2] = {
    id: 'inspect-earlier',
    execute: { graph: 'cipher', bindings: {
      ...lesson.steps[1].execute.bindings, 'key.value': { constant: 'second-key' },
    } },
    visualizer: lesson.steps[1].visualizer,
  }
  await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('β?δ (alphabet-text<custom>)')
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('γ?γ (alphabet-text<custom>)')
  const region = screen.getByRole('region', { name: 'Classical cipher position mapping' })
  expect(within(region).getByText('α → β')).toBeVisible()
  expect(within(region).getByText('β → δ')).toBeVisible()
  const cells = [...region.querySelectorAll('[data-mapped]')]
  expect(cells.map((cell) => within(cell as HTMLElement).getByText(/Key:|No key consumed/).textContent)).toEqual([
    'Key: β', 'No key consumed', 'Key: γ',
  ])
})

it('keeps affine parameters with the earlier ciphertext from a different graph and output node', async () => {
  const documents = classicalV2Documents('affine')
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'α?β'
  lesson.graphs.earlier = structuredClone(lesson.graphs.cipher)
  lesson.graphs.earlier.nodes.at(-1).id = 'earlier-cipher'
  lesson.graphs.earlier.outputs[0].node = 'earlier-cipher'
  lesson.steps[1].execute.graph = 'earlier'
  lesson.steps[1].visualizer.bindings.ciphertext.output = 'earlier-cipher.text'
  lesson.constants['second-a'] = { type: lesson.inputs.a.type, encoding: 'integer', value: -2 }
  lesson.constants['second-b'] = { type: lesson.inputs.b.type, encoding: 'integer', value: 1 }
  lesson.steps.push({
    id: 'inspect-earlier',
    execute: { graph: 'cipher', bindings: {
      ...lesson.steps[1].execute.bindings,
      'a.value': { constant: 'second-a' }, 'b.value': { constant: 'second-b' },
    } },
    visualizer: lesson.steps[1].visualizer,
  })
  await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('😀?β (alphabet-text<custom>)')
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('β?😀 (alphabet-text<custom>)')
  const region = screen.getByRole('region', { name: 'Classical cipher position mapping' })
  expect(within(region).getByText('α → 😀')).toBeVisible()
  expect(within(region).getByText('β → β')).toBeVisible()
  expect(within(region).getByLabelText('Affine formula')).toHaveTextContent('y = (a × x + b) mod 5, a = 2, b = -1')
})

it('keeps an earlier-bound Caesar result read-only while the current execution retains its slider', async () => {
  const lesson = parse(caesarV2Documents.lesson)
  lesson.inputs.message.default = 'α?β'
  lesson.constants['later-shift'] = { type: lesson.inputs.rotation.type, encoding: 'integer', value: -1 }
  lesson.steps.push({
    id: 'inspect-earlier',
    execute: { graph: 'cipher', bindings: {
      ...lesson.steps[1].execute.bindings, 'rotation.value': { constant: 'later-shift' },
    } },
    visualizer: structuredClone(lesson.steps[1].visualizer),
  })
  await openLesson({ ...caesarV2Documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('β?γ (alphabet-text<custom>)')
  const current = screen.getByRole('region', { name: 'Classical cipher position mapping' })
  expect(within(current).getByRole('slider', { name: 'Caesar shift' })).toBeVisible()
  expect(within(current).getByText('Committed shift: 1')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('😀?α (alphabet-text<custom>)')
  const earlier = screen.getByRole('region', { name: 'Classical cipher position mapping' })
  expect(within(earlier).getByText('α → β')).toBeVisible()
  expect(within(earlier).getByText('β → γ')).toBeVisible()
  expect(within(earlier).getByText('Committed shift: 1')).toBeVisible()
  expect(within(earlier).queryByRole('slider')).not.toBeInTheDocument()
})

it.each([
  ['vigenere', 'Key', '?', 'βγ', 'cipher.invalid-vigenere-key'],
  ['substitution', 'Key', 'ααααα', '😀γδαβ', 'cipher.invalid-substitution-key'],
  ['affine', 'Multiplier', '5', '2', 'cipher.invalid-affine-key'],
] as const)('retains %s key validation and Strict diagnostics in a real v2 Lesson', async (kind, keyLabel, invalid, valid, code) => {
  await openLesson(classicalV2Documents(kind))
  fireEvent.change(screen.getByLabelText(keyLabel), { target: { value: invalid } })
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(await screen.findByText(new RegExp(code))).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Classical cipher position mapping' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
  fireEvent.change(await screen.findByLabelText(keyLabel), { target: { value: valid } })
  fireEvent.change(screen.getByLabelText('Policy'), { target: { value: 'strict' } })
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(await screen.findByText(/cipher.unmapped-symbol/)).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Classical cipher position mapping' })).not.toBeInTheDocument()
})

it('retains transposition row validation and short-input warnings in both existing directions', async () => {
  await openLesson(classicalV2Documents('transposition'))
  fireEvent.change(screen.getByLabelText('Rows'), { target: { value: '1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(await screen.findByText(/cipher.invalid-transposition-rows/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
  fireEvent.change(await screen.findByLabelText('Rows'), { target: { value: '3' } })
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: '😀' } })
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('😀 (text)')
  expect(screen.getByText('The text length is smaller than the encryption parameter; encryption leaves the text unchanged.')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  await screen.findByText('😀 (text)')
  expect(await screen.findByText('The text length is smaller than the decryption parameter; decryption leaves the text unchanged.')).toBeVisible()
})

it('only warns about a pending previous result after one second of the latest edit', async () => {
  let hold = false
  let finish: (() => void) | undefined
  let fail: (() => void) | undefined
  class DeferredWorker extends LocalWorker {
    override postMessage(request: WorkerRequest): void {
      if (!hold) return super.postMessage(request)
      finish = () => super.postMessage(request)
      fail = () => this.dispatchEvent(new Event('error'))
    }
  }
  await openLesson(classicalV2Documents('caesar', true), 'en-US', 'Message', DeferredWorker)
  const slider = await screen.findByRole('slider', { name: 'Caesar shift' })
  const shift = screen.getByRole('textbox', { name: 'Signed shift' })
  const warning = () => screen.queryByText('Showing the result from previous valid inputs.')
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    hold = true
    fireEvent.keyDown(slider, { key: 'ArrowDown' })
    fireEvent.keyUp(slider, { key: 'ArrowDown' })
    expect(shift).toHaveValue('0')
    advance(999)
    expect(warning()).not.toBeInTheDocument()
    expect(screen.getByText('βγ😀 ? (alphabet-text<custom>)')).toBeVisible()
    await act(async () => { finish!() })
    advance(1)
    expect(warning()).not.toBeInTheDocument()
    expect(screen.getByText('αβδ ? (alphabet-text<custom>)')).toBeVisible()

    fireEvent.change(shift, { target: { value: '-1' } })
    advance(600)
    fireEvent.change(shift, { target: { value: '-2' } })
    advance(999)
    expect(warning()).not.toBeInTheDocument()
    advance(1)
    expect(warning()).toBeVisible()
    expect(screen.getByText('αβδ ? (alphabet-text<custom>)')).toBeVisible()
    await act(async () => { finish!() })
    expect(warning()).not.toBeInTheDocument()
    expect(screen.getByText('δ😀β ? (alphabet-text<custom>)')).toBeVisible()

    fireEvent.change(shift, { target: { value: '2' } })
    await act(async () => { fail!() })
    expect(screen.getByText(/execution.worker-error/)).toBeVisible()
    expect(warning()).toBeVisible()
    expect(screen.getByText('δ😀β ? (alphabet-text<custom>)')).toBeVisible()
  } finally {
    vi.useRealTimers()
  }
})

it('retains the executed visualization and exact alphabet draft across Steps and languages', async () => {
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  const [execution] = lesson.steps
  lesson.steps.push({ id: 'notes', prose: 'session' })
  execution.inputs = execution.inputs.filter(({ input }: { input: string }) => input !== 'rotation')
  await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
  expect(await screen.findByText('βγ😀 ? (alphabet-text<custom>)')).toBeVisible()
  expect(screen.queryByLabelText('Signed shift')).not.toBeInTheDocument()
  expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  const alphabet = screen.getByRole('textbox', { name: 'Base alphabet' })
  for (const draft of ['', 'α', 'αα']) {
    fireEvent.change(alphabet, { target: { value: draft } })
    expect(alphabet).toHaveValue(draft)
    expect(alphabet).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Showing the result from previous valid inputs.')).toBeVisible()
    expect(screen.getByText('βγ😀 ? (alphabet-text<custom>)')).toBeVisible()
    expect(within(screen.getByRole('region', { name: 'Classical cipher position mapping' }))
      .getByText('Committed shift: 1')).toBeVisible()
  }
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.queryByRole('textbox', { name: 'Base alphabet' })).not.toBeInTheDocument()
  await act(async () => { await i18n.changeLanguage('zh-CN') })
  fireEvent.click(await screen.findByRole('button', { name: '上一步' }))
  const translated = await screen.findByRole('textbox', { name: '基础字母表' })
  expect(translated).toHaveValue('αα')
  expect(translated).toHaveAccessibleDescription('字母表符号必须唯一。')
  expect(screen.getByText('当前显示的是先前有效输入的结果。')).toBeVisible()
  fireEvent.change(translated, { target: { value: 'αβδγ😀' } })
  expect(await screen.findByText('βδγ ? (alphabet-text<custom>)')).toBeVisible()
  expect(screen.queryByText('当前显示的是先前有效输入的结果。')).not.toBeInTheDocument()
})

it.each([
  ['caesar', [['Message', 'αβ', 'βγ'], ['Base alphabet', 'αβδγ😀', 'βδ'], ['Signed shift', '-1', '😀α']]],
  ['vigenere', [['Message', 'αβ', 'βδ'], ['Base alphabet', 'αβδγ😀', 'β😀'], ['Key', 'δ', 'δγ']]],
  ['affine', [['Message', 'αβγ', '😀βδ'], ['Base alphabet', 'αβδγ😀', '😀βα'], ['Multiplier', '-2', '😀δγ'], ['Offset', '1', 'β😀α']]],
  ['substitution', [['Message', 'αβγ', '😀γδ'], ['Base alphabet', 'αβδγ😀', '😀γα'], ['Key', 'αβδ😀γ', 'αβ😀']]],
  ['transposition', [['Message', 'ABCDE', 'ADBEC'], ['Rows', '2', 'ACEBD']]],
] as const)('validates and runs the %s demo with same-Step editors', async (kind, edits) => {
  const documents = classicalV2Documents(kind, true)
  const report = validateLessonDocuments(documents, visualizerCatalog)
  expect(report.diagnostics).toEqual([])
  expect(report.dryRun?.steps.map(({ id }) => id)).toEqual(['encrypt'])
  await openLesson(documents)
  const outputs = await screen.findByRole('table', { name: 'Graph outputs' })
  expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Previous' })).not.toBeInTheDocument()
  const type = kind === 'transposition' ? 'text' : 'alphabet-text<custom>'
  for (const [label, draft, expected] of edits) {
    fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value: draft } })
    await within(outputs).findByText(`${expected} (${type})`)
  }
  if (kind === 'transposition') expect(screen.queryByLabelText('Base alphabet')).not.toBeInTheDocument()
  else {
    const message = screen.getByRole('textbox', { name: 'Message' })
    const policy = screen.getByRole('combobox', { name: 'Policy' })
    const [last] = edits.slice(-1)
    const [, source] = edits[0]
    const result = last[2]
    await act(async () => { fireEvent.change(policy, { target: { value: 'strict' } }) })
    expect(screen.queryByText('Showing the result from previous valid inputs.')).not.toBeInTheDocument()
    expect(within(outputs).getByText(`${result} (${type})`)).toBeVisible()
    fireEvent.change(message, { target: { value: `${source}?` } })
    expect(message).toHaveAccessibleDescription('Strict alphabet policy rejects symbols outside the mapping.')
    expect(screen.getByText('Showing the result from previous valid inputs.')).toBeVisible()
    fireEvent.change(policy, { target: { value: 'preserve' } })
    await within(outputs).findByText(`${result}? (${type})`)
    expect(message).not.toHaveAttribute('aria-invalid')
    fireEvent.change(message, { target: { value: source } })
    await within(outputs).findByText(`${result} (${type})`)
  }
  if (kind !== 'caesar' && kind !== 'affine') {
    const [, source] = edits[0]
    const ciphertext = edits[edits.length - 1][2]
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: ciphertext } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Direction' }), { target: { value: 'decrypt' } })
    await within(outputs).findByText(`${source} (${type})`)
  }
})

it('shows a field error without a previous result when the first editable draft is invalid', async () => {
  const documents = classicalV2Documents('vigenere', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.key.default = ''
  const dispatch = vi.spyOn(LocalWorker.prototype, 'postMessage')
  try {
    await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
    const key = screen.getByRole('textbox', { name: 'Key' })
    expect(key).toHaveValue('')
    expect(key).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByRole('table', { name: 'Graph outputs' })).not.toBeInTheDocument()
    expect(screen.queryByText('Showing the result from previous valid inputs.')).not.toBeInTheDocument()
    expect(dispatch).not.toHaveBeenCalled()
    fireEvent.change(key, { target: { value: 'βγ' } })
    expect(await screen.findByText('β?δ δααγ (alphabet-text<custom>)')).toBeVisible()
    expect(dispatch).toHaveBeenCalledTimes(1)
  } finally {
    dispatch.mockRestore()
  }
})

it('keeps CR and LF in an edited alphabet and pastes escape-looking symbols literally', async () => {
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'α'
  lesson.graphs.cipher.alphabetMappings[0].symbols = [...'α\r\nβ']
  const execution = lesson.steps[0]
  execution.id = 'constructor'
  execution.visualizer.bindings.ciphertext.step = execution.id
  execution.visualizer.bindings.trace.step = execution.id
  const dispatch = vi.spyOn(LocalWorker.prototype, 'postMessage')
  try {
    await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
    const alphabet = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Base alphabet' })
    const outputs = await screen.findByRole('table', { name: 'Graph outputs' })
    const output = () => outputs.querySelector('td')?.textContent
    expect(output()).toBe('\r (alphabet-text<custom>)')
    const displayed = alphabet.value
    await act(async () => { fireEvent.change(alphabet, { target: { value: displayed + 'γ' } }) })
    expect(screen.queryByText('Showing the result from previous valid inputs.')).not.toBeInTheDocument()
    expect(output()).toBe('\r (alphabet-text<custom>)')
    expect(alphabet).toHaveValue('α\\r\nβγ')

    fireEvent.change(screen.getByRole('textbox', { name: 'Signed shift' }), { target: { value: '2' } })
    await waitFor(() => expect(output()).toBe('\n (alphabet-text<custom>)'))

    alphabet.setSelectionRange(0, alphabet.value.length)
    fireEvent.paste(alphabet, { clipboardData: { getData: () => 'α\\r\r\nβ' } })
    await waitFor(() => expect(output()).toBe('r (alphabet-text<custom>)'))
    expect(alphabet).toHaveValue('α\\\\r\\r\nβ')
    expect(dispatch.mock.lastCall?.[0]).toMatchObject({
      payload: { graph: { alphabetMappings: [{ symbols: [...'α\\r\r\nβ'] }] } },
    })
  } finally {
    dispatch.mockRestore()
  }
})

it('refreshes the earlier owner of a cached read-only presentation after a settled shared edit', async () => {
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'αβ'
  lesson.constants['edit-rotation'] = { type: lesson.inputs.rotation.type, encoding: 'integer', value: -1 }
  lesson.constants['inspect-message'] = { type: lesson.inputs.message.type, encoding: 'text', value: 'αβ' }
  const [edit] = lesson.steps
  const producer = structuredClone(edit)
  delete producer.inputs
  delete producer.edit_alphabet
  edit.id = 'edit'
  edit.inputs = [{ input: 'message', prompt: 'message' }]
  edit.execute.bindings['rotation.value'] = { constant: 'edit-rotation' }
  edit.visualizer.bindings.ciphertext.step = edit.id
  edit.visualizer.bindings.trace.step = edit.id
  delete edit.edit_alphabet
  lesson.graphs.inspect = structuredClone(lesson.graphs.cipher)
  lesson.graphs.inspect.nodes.at(-1).id = 'inspect-cipher'
  lesson.graphs.inspect.outputs[0].node = 'inspect-cipher'
  lesson.steps = [
    { id: 'intro', prose: 'session' }, producer, edit, {
      id: 'inspect',
      execute: { graph: 'inspect', bindings: {
        ...edit.execute.bindings, 'message.value': { constant: 'inspect-message' },
      } },
      visualizer: structuredClone(producer.visualizer),
    },
  ]
  const dispatch = vi.spyOn(LocalWorker.prototype, 'postMessage')
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  try {
    await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) }, 'en-US', '')
    next()
    await screen.findByText('βγ (alphabet-text<custom>)')
    next()
    await screen.findByLabelText('Message')
    await screen.findByText('😀α (alphabet-text<custom>)')
    next()
    await waitFor(() => expect(screen.queryByLabelText('Message')).not.toBeInTheDocument())
    expect(await screen.findByText('Committed shift: 1')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    fireEvent.change(await screen.findByLabelText('Message'), { target: { value: 'βγ' } })
    await screen.findByText('αβ (alphabet-text<custom>)')
    dispatch.mockClear()
    next()
    await waitFor(() => expect(screen.queryByLabelText('Message')).not.toBeInTheDocument())
    const region = await screen.findByRole('region', { name: 'Classical cipher position mapping' })
    expect(within(region).getByText('β → γ')).toBeVisible()
    expect(within(region).getByText('γ → δ')).toBeVisible()
    expect(within(region).getByText('Committed shift: 1')).toBeVisible()
    expect(within(region).queryByRole('slider')).not.toBeInTheDocument()
    expect(screen.getByText('😀α (alphabet-text<custom>)')).toBeVisible()
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch.mock.lastCall?.[0]).toMatchObject({ payload: { inputs: {
      'message.value': { symbols: ['β', 'γ'] },
      'rotation.value': { value: 1 },
    } } })
  } finally {
    dispatch.mockRestore()
  }
})

it.each([
  ['known invalid text', 'α?', 'γ?', 0, false],
  ['known invalid text in a two-operation prerequisite', 'α?', 'δ?', 0, true],
  ['text known after the prerequisite', 'αβ', 'δγ', 1, false],
] as const)('keeps the shared Strict diagnostic on Policy for %s', async (_, message, previous, upstreamRequests, chained) => {
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = message
  const [edit] = lesson.steps
  const producer = structuredClone(edit)
  delete producer.inputs
  delete producer.edit_alphabet
  edit.id = 'edit'
  edit.inputs = [{ input: 'policy', prompt: 'policy' }]
  delete edit.edit_alphabet
  if (chained) {
    const chain = structuredClone(lesson.graphs.cipher)
    const second = structuredClone(chain.nodes.at(-1))
    second.id = 'second'
    second.inputs.text = { node: 'cipher', port: 'text' }
    chain.nodes.push(second)
    chain.outputs = [{ node: 'second', port: 'text' }]
    lesson.graphs.chain = chain
    producer.execute.graph = 'chain'
    producer.visualizer.bindings.ciphertext.output = 'second.text'
  }
  const source = producer.visualizer.bindings.ciphertext
  edit.execute.bindings['message.value'] = source
  edit.visualizer.bindings.plaintext = source
  edit.visualizer.bindings.ciphertext.step = edit.id
  edit.visualizer.bindings.trace.step = edit.id
  if (upstreamRequests) {
    lesson.graphs.edit = structuredClone(lesson.graphs.cipher)
    lesson.graphs.edit.alphabetMappings[0].symbols = [...'αβδ😀']
    edit.execute.graph = 'edit'
  }
  lesson.steps = [producer, edit]
  if (!upstreamRequests) {
    lesson.constants['inspect-policy'] = { type: lesson.inputs.policy.type, encoding: 'policy', value: 'preserve' }
    lesson.steps.push({
      id: 'inspect',
      execute: { graph: 'cipher', bindings: {
        ...producer.execute.bindings, 'policy.value': { constant: 'inspect-policy' },
      } },
      visualizer: structuredClone(producer.visualizer),
    })
  }

  const dispatch = vi.spyOn(LocalWorker.prototype, 'postMessage')
  try {
    await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) }, 'en-US', '')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    let policy = await screen.findByRole('combobox', { name: 'Policy' })
    await screen.findByText(`${previous} (alphabet-text<custom>)`)
    if (!upstreamRequests) {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Next' })) })
      await screen.findByText('β? (alphabet-text<custom>)')
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Previous' })) })
      policy = await screen.findByRole('combobox', { name: 'Policy' })
    }
    dispatch.mockClear()
    await act(async () => { fireEvent.change(policy, { target: { value: 'strict' } }) })
    expect(policy).toHaveValue('strict')
    expect(policy).toHaveAccessibleDescription('Strict alphabet policy rejects symbols outside the mapping.')
    expect(screen.getByText('Showing the result from previous valid inputs.')).toBeVisible()
    expect(screen.getByText(`${previous} (alphabet-text<custom>)`)).toBeVisible()
    expect(screen.queryByText(/lesson.missing-step-result/)).not.toBeInTheDocument()
    expect(dispatch).toHaveBeenCalledTimes(upstreamRequests)

    if (!upstreamRequests) {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Next' })) })
      expect(screen.queryByRole('combobox', { name: 'Policy' })).not.toBeInTheDocument()
      expect(screen.getByText('β? (alphabet-text<custom>)')).toBeVisible()
      expect(dispatch).not.toHaveBeenCalled()
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Previous' })) })
      policy = await screen.findByRole('combobox', { name: 'Policy' })
      expect(policy).toHaveAccessibleDescription('Strict alphabet policy rejects symbols outside the mapping.')
      expect(screen.getByText(`${previous} (alphabet-text<custom>)`)).toBeVisible()
      expect(dispatch).not.toHaveBeenCalled()
    }

    if (!upstreamRequests) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
      })
      expect(screen.queryByRole('combobox', { name: 'Policy' })).not.toBeInTheDocument()
      expect(screen.queryByRole('table', { name: 'Graph outputs' })).not.toBeInTheDocument()
      const producerRequests = dispatch.mock.calls.length
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      })
      policy = screen.getByRole('combobox', { name: 'Policy' })
      expect(policy).toHaveValue('strict')
      expect(policy).toHaveAccessibleDescription('Strict alphabet policy rejects symbols outside the mapping.')
      expect(screen.getByText('Showing the result from previous valid inputs.')).toBeVisible()
      expect(screen.getByText(`${previous} (alphabet-text<custom>)`)).toBeVisible()
      expect(screen.queryByText(/lesson.missing-step-result/)).not.toBeInTheDocument()
      expect(producerRequests).toBe(0)
      expect(dispatch).not.toHaveBeenCalled()
    }

    await act(async () => { fireEvent.change(policy, { target: { value: 'preserve' } }) })
    expect(policy).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByText('Showing the result from previous valid inputs.')).not.toBeInTheDocument()
    expect(screen.getByText(`${previous} (alphabet-text<custom>)`)).toBeVisible()
    expect(dispatch).toHaveBeenCalledTimes(upstreamRequests + 2)
    const producerMessage = upstreamRequests ? 'βγ' : chained ? 'γ?' : 'β?'
    expect(dispatch.mock.lastCall?.[0]).toMatchObject({ payload: { inputs: {
      'message.value': { symbols: [...producerMessage] },
      'policy.value': { value: 'preserve' },
    } } })
  } finally {
    dispatch.mockRestore()
  }
})

it('submits an exact CR permutation and preserves message and key drafts in Learning', async () => {
  const documents = classicalV2Documents('substitution', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'αβ'
  lesson.inputs.key.default = 'βα'
  lesson.graphs.cipher.alphabetMappings[0].symbols = ['α', 'β']
  lesson.steps.push({ id: 'notes', prose: 'session' })
  const dispatch = vi.spyOn(LocalWorker.prototype, 'postMessage')
  try {
    await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
    const outputs = await screen.findByRole('table', { name: 'Graph outputs' })
    expect(outputs.querySelector('td')?.textContent).toBe('βα (alphabet-text<custom>)')
    const alphabet = screen.getByRole('textbox', { name: 'Base alphabet' })
    const key = screen.getByRole('textbox', { name: 'Key' })
    await act(async () => { fireEvent.change(alphabet, { target: { value: 'αβ\\r' } }) })
    expect(key).toHaveAttribute('aria-invalid', 'true')
    await act(async () => { fireEvent.change(key, { target: { value: '\\rαβ' } }) })
    expect(outputs.querySelector('td')?.textContent).toBe('\rα (alphabet-text<custom>)')
    expect(key).not.toHaveAttribute('aria-invalid')

    const message = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' })
    const raw = 'α\r\\rβ'
    message.select()
    await act(async () => { fireEvent.paste(message, { clipboardData: { getData: () => raw } }) })
    expect(message).toHaveValue('α\\r\\\\rβ')
    expect(message.selectionStart).toBe(message.value.length)
    expect(outputs.querySelector('td')?.textContent).toBe('\rβ\\rα (alphabet-text<custom>)')
    expect(dispatch.mock.lastCall?.[0]).toMatchObject({ payload: { inputs: {
      'message.value': { symbols: [...raw] },
      'key.value': { symbols: [...'\rαβ'] },
    } } })

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Next' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Previous' })) })
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('α\\r\\\\rβ')
    expect(screen.getByRole('textbox', { name: 'Key' })).toHaveValue('\\rαβ')
    expect(screen.getByRole('textbox', { name: 'Base alphabet' })).toHaveValue('αβ\\r')
    expect(screen.getByRole('table', { name: 'Graph outputs' }).querySelector('td')?.textContent).toBe('\rβ\\rα (alphabet-text<custom>)')
  } finally {
    dispatch.mockRestore()
  }
})

it('preserves CR, LF and literal backslash when pasting into free-text transposition', async () => {
  const documents = classicalV2Documents('transposition', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'A\r\n\\B'
  lesson.inputs.rows.default = 2
  await openLesson({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) })
  const message = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' })
  const outputs = await screen.findByRole('table', { name: 'Graph outputs' })
  expect(message).toHaveValue('A\\r\n\\\\B')
  expect(outputs.querySelector('td')?.textContent).toBe('A\nB\r\\ (text)')

  message.setSelectionRange(message.value.length - 1, message.value.length - 1)
  await act(async () => { fireEvent.paste(message, { clipboardData: { getData: () => 'r' } }) })
  expect(message).toHaveValue('A\\r\n\\\\rB')
  expect(message.selectionStart).toBe(message.value.length - 1)
  expect(message.selectionEnd).toBe(message.selectionStart)
  expect(outputs.querySelector('td')?.textContent).toBe('A\nr\r\\B (text)')
})
