import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'
import { OverlaysProvider } from '@blueprintjs/core'
import { MemoryRouter } from 'react-router-dom'
import { of } from 'rxjs'
import i18n from '../app/i18n'
import { LearningPage } from './index'
import { compileLesson, createBrowserLessonSession } from '../lesson_runtime'
import { executeWorkerRequest, type Diagnostic } from '../crypto_graph'

const lesson = `version: 2
id: locale-split
default_locale: en-US
constants: {}
inputs:
  plaintext: {type: {family: bits, size: 8}, encoding: hex-block, default: "12"}
  changed_plaintext: {type: {family: bits, size: 8}, encoding: hex-block, default: "92"}
graphs: {}
steps:
  - id: experiment
    prose: intro
    bit_flip:
      - {input: plaintext, changed: changed_plaintext, prompt: source}
`
const content = 'title: Authored English Lesson\nsummary: Authored summary.\ntexts: {intro: Authored English prose., source: Authored plaintext}\n'
const previousWorker = globalThis.Worker

afterEach(async () => {
  cleanup()
  globalThis.Worker = previousWorker
  await i18n.changeLanguage('en-US')
})

it.each([
  ['en-US', 'Input does not match its declared type and encoding.', 'Operation execution failed.', 'Input does not match its declared type.'],
  ['zh-CN', '输入不符合声明的类型和编码。', '操作执行失败。', '输入不符合声明的类型和编码。'],
  ['fr-FR', 'Input does not match its declared type and encoding.', 'Operation execution failed.', 'Input does not match its declared type.'],
])('resolves diagnostic and unrelated runtime messages through native resources in %s', (language, invalidInput, operationFailed, inputType) => {
  const t = i18n.getFixedT(language, 'translations')
  expect(t('learning.runtime.lesson.invalid-input')).toBe(invalidInput)
  expect(t('learning.runtime.operation-failed')).toBe(operationFailed)
  expect(t('learning.runtime.inputType')).toBe(inputType)
})

const executionLesson = `version: 2
id: locale-split
default_locale: en-US
inputs:
  original: {type: {family: bits, size: 16}, encoding: hex, default: "0x1234"}
  replacement: {type: {family: bits, size: 16}, encoding: hex, default: "0xabcd"}
constants: {}
graphs:
  source:
    nodes:
      - {id: value, operation: core.source@1, parameters: {type: {family: bits, size: 16}}}
    outputs: [{node: value, port: value}]
steps:
  - id: experiment
    execute: {graph: source, bindings: {value.value: {input: original}}}
`

const renderExecutionLesson = (document: string) => {
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: document, locale: content } },
    })),
  })
  render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
    <LearningPage />
  </OverlaysProvider></MemoryRouter></ApolloProvider>)
}

const executionWorker = (respond = executeWorkerRequest) => {
  const requests: string[] = []
  class WorkerStub {
    private listener?: (event: MessageEvent<unknown>) => void
    addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void): void {
      if (type === 'message') this.listener = listener
    }
    postMessage(request: Parameters<typeof executeWorkerRequest>[0]): void {
      requests.push(request.requestId)
      queueMicrotask(() => this.listener?.({ data: respond(request) } as MessageEvent<unknown>))
    }
    terminate(): void {}
  }
  globalThis.Worker = WorkerStub as unknown as typeof Worker
  return requests
}

it.each([
  ['operation-failed', 'Operation execution failed.', '操作执行失败。'],
  ['execution.node-limit', 'The expanded graph exceeds the node limit.', '展开的图超出节点数量限制。'],
  ...['lesson-invalid-input', 'inputType', 'lesson', 'constructor', '__proto__', 'toString', 'runtime.custom-failure', 'external.failure']
    .map((code): [string, undefined, undefined] => [code, undefined, undefined]),
] satisfies [string, string | undefined, string | undefined][])('re-presents %s without re-executing or changing the diagnostic payload', async (code, en, zh) => {
  const failure: Diagnostic = {
    code,
    message: 'External $t(learning.policy.preserve) {{unchanged}} <message>&',
    path: 'external.path',
    span: { file: 'external.yaml', line: 7, column: 11 },
    details: { request: 17, retained: true },
  }
  const original = structuredClone(failure)
  const requests = executionWorker((request) => ({
    requestId: request.requestId, kind: 'diagnostic', diagnostics: [failure],
  }))
  const documents = { lesson: executionLesson, locales: { 'en-US': content } }
  const created = createBrowserLessonSession(documents, 'en-US', i18n.getFixedT('en-US', 'translations'))
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  try {
    await created.value.enter()
    expect(created.value.state().executionDiagnostics.experiment).toEqual(original)
    renderExecutionLesson(executionLesson)
    await screen.findByText((text) => text.startsWith(`${code}:`))
    expect(requests).toHaveLength(2)
    const completed = [...requests]
    for (const [language, location, summary] of [['zh-CN', '位置', zh], ['en-US', 'at', en], ['fr-FR', 'at', en]] as const) {
      await act(async () => { await i18n.changeLanguage(language) })
      const row = await screen.findByText((text) => text.startsWith(`${code}:`))
      expect(row.textContent).toBe(`${code}: ${summary ?? original.message} (external.path) ${location} external.yaml:7:11`)
      expect(created.value.updateDocuments(documents, language, i18n.getFixedT(language, 'translations')).ok).toBe(true)
      expect(created.value.state().executionDiagnostics.experiment).toEqual(original)
      expect(requests).toEqual(completed)
    }
    expect(failure).toEqual(original)
  } finally {
    created.value.dispose()
  }
})

it('retains a Worker input-limit diagnostic and its details across locale updates', async () => {
  const requests = executionWorker()
  const documents = {
    lesson: executionLesson.replace('steps:', 'limits: {inputBytes: 1}\nsteps:'),
    locales: { 'en-US': content },
  }
  const created = createBrowserLessonSession(documents, 'zh-CN', i18n.getFixedT('zh-CN', 'translations'))
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  try {
    await created.value.enter()
    const failure = created.value.state().executionDiagnostics.experiment
    expect(failure).toMatchObject({
      code: 'execution.input-limit',
      message: 'Execution input exceeds the input limit.',
      path: 'inputs',
      details: { limit: 1, actual: 2 },
    })
    for (const language of ['en-US', 'fr-FR', 'zh-CN']) {
      expect(created.value.updateDocuments(documents, language, i18n.getFixedT(language, 'translations')).ok).toBe(true)
      expect(created.value.state().executionDiagnostics.experiment).toEqual(failure)
    }
    expect(requests).toHaveLength(1)
  } finally {
    created.value.dispose()
  }
})

it('keeps a previous Step result while correcting another input in the current language', async () => {
  const requests = executionWorker()
  renderExecutionLesson(`${executionLesson}  - id: edit
    inputs: [{input: replacement, prompt: source}]
  - id: publish
    execute: {graph: source, bindings: {value.value: {input: replacement}}}
`)
  expect(await screen.findByRole('table', { name: 'Graph outputs' })).toHaveTextContent('0x1234')
  fireEvent.click(screen.getByRole('button', { name: 'Next' }))
  const draft = await screen.findByRole('textbox', { name: 'Authored plaintext' })
  fireEvent.change(draft, { target: { value: 'zz' } })
  await act(async () => { await i18n.changeLanguage('zh-CN') })
  expect(await screen.findByText('输入不符合声明的类型和编码。')).toBeVisible()
  expect(draft).toHaveValue('zz')
  fireEvent.click(screen.getByRole('button', { name: '上一步' }))
  expect(await screen.findByRole('table', { name: '图输出' })).toHaveTextContent('0x1234')
  expect(requests).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  const retainedDraft = await screen.findByRole('textbox', { name: /Authored plaintext/ })
  expect(retainedDraft).toHaveValue('zz')
  fireEvent.change(retainedDraft, { target: { value: '0x5678' } })
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  expect(await screen.findByRole('table', { name: '图输出' })).toHaveTextContent('0x5678')
  expect(requests).toHaveLength(2)
})

it('localizes diagnostic location copy while preserving source coordinates', async () => {
  await i18n.changeLanguage('zh-CN')
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: lesson.replace('version: 2', 'version: 9'), locale: content } },
    })),
  })
  render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
    <LearningPage />
  </OverlaysProvider></MemoryRouter></ApolloProvider>)
  expect(await screen.findByText(/lesson.unsupported-version: 不支持的课程版本。请使用版本 2 或省略版本字段。/))
    .toHaveTextContent('位置 lesson.yaml:1:10')
})

it.each([
  ['en-US', 'Unsupported Lesson version. Use version 2 or omit the version field.'],
  ['zh-CN', '不支持的课程版本。请使用版本 2 或省略版本字段。'],
])('uses generic unsupported-version guidance for version 9 in %s without executing', async (language, copy) => {
  await i18n.changeLanguage(language)
  const WorkerStub = vi.fn()
  vi.stubGlobal('Worker', WorkerStub)
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: lesson.replace('version: 2', 'version: 9'), locale: content } },
    })),
  })
  try {
    render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
      <LearningPage />
    </OverlaysProvider></MemoryRouter></ApolloProvider>)
    const row = await screen.findByText((text) => text.startsWith('lesson.unsupported-version:'))
    expect(row).toHaveTextContent(copy)
    expect(row).not.toHaveTextContent('docs/MIGRATION-v2.md')
    expect(row).not.toHaveTextContent(/v1|版本 1/)
    expect(WorkerStub).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  ['en-US', /Lesson schema v1 has retired\. See docs\/MIGRATION-v2\.md/],
  ['zh-CN', /课程版本 v1 已停用。请参阅 docs\/MIGRATION-v2\.md/],
])('shows actionable v1 retirement guidance in %s without executing the Lesson', async (language, guidance) => {
  await i18n.changeLanguage(language)
  const WorkerStub = vi.fn()
  vi.stubGlobal('Worker', WorkerStub)
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: executionLesson.replace('version: 2', 'version: 1'), locale: content } },
    })),
  })
  try {
    render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
      <LearningPage />
    </OverlaysProvider></MemoryRouter></ApolloProvider>)
    const row = await screen.findByText((text) => text.startsWith('lesson.unsupported-version:'))
    expect(row).toHaveTextContent(guidance)
    expect(row).toHaveTextContent('docs/MIGRATION-v2.md')
    expect(screen.queryByRole('table')).toBeNull()
    expect(WorkerStub).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([
  ['en-US', 'This feature was retired with Lesson schema v1. See docs/MIGRATION-v2.md for the supported version 2 form.'],
  ['zh-CN', '此功能已随课程版本 v1 停用。请参阅 docs/MIGRATION-v2.md 了解版本 2 的可用写法。'],
])('shows retirement guidance without recommending v1 for retired fields in %s', async (language, copy) => {
  await i18n.changeLanguage(language)
  const retiredLesson = `version: 2
id: locale-split
default_locale: en-US
inputs: {}
constants: {}
graphs:
  source:
    traceLevel: detail
    nodes:
      - {id: value, operation: core.source@1, parameters: {type: {family: bits, size: 8}, value: "0x00"}}
    outputs: [{node: value, port: value}]
steps: [{id: intro, prose: intro}]
`
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: retiredLesson, locale: content } },
    })),
  })
  render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
    <LearningPage />
  </OverlaysProvider></MemoryRouter></ApolloProvider>)
  const row = await screen.findByText((text) => text.startsWith('lesson.v1-feature-in-v2:'))
  expect(row).toHaveTextContent(copy)
  expect(row).not.toHaveTextContent(/requires Lesson version 1|需要课程版本 1/)
})

it('switches bit-flip UI language while authored Lesson content keeps its own fallback', async () => {
  await i18n.changeLanguage('zh-CN')
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson, locale: operation.variables.language === 'en-US' ? content : null } },
    })),
  })
  render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
    <LearningPage />
  </OverlaysProvider></MemoryRouter></ApolloProvider>)
  expect(await screen.findByRole('heading', { name: 'Authored English Lesson' })).toBeVisible()
  expect(screen.getByRole('group', { name: '单比特变化' })).toBeVisible()
  expect(screen.getByLabelText('翻转位（从最高位 0 开始）')).toBeVisible()
  expect(screen.getByText('Authored English prose.')).toBeVisible()

  await act(async () => { await i18n.changeLanguage('fr-FR') })
  expect(await screen.findByRole('group', { name: 'One-bit change' })).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Authored English Lesson' })).toBeVisible()
  expect(screen.getByLabelText('Flip bit (MSB-first, starting at 0)')).toBeVisible()
  expect(screen.getByText('Authored English prose.')).toBeVisible()
})

it('renders retained Lesson input summaries in the UI language and keeps authored prompts and input intact', async () => {
  const inputLesson = lesson.replace('    prose: intro', '    prose: intro\n    inputs: [{input: plaintext, prompt: source}]')
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: inputLesson, locale: operation.variables.language === 'en-US' ? content : null } },
    })),
  })
  await i18n.changeLanguage('zh-CN')
  render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
    <LearningPage />
  </OverlaysProvider></MemoryRouter></ApolloProvider>)
  const input = await screen.findByRole('textbox')
  fireEvent.change(input, { target: { value: 'zz' } })
  for (const [language, summary] of [['zh-CN', '输入不符合声明的类型和编码。'], ['en-US', 'Input does not match its declared type and encoding.'], ['fr-FR', 'Input does not match its declared type and encoding.'], ['zh-CN', '输入不符合声明的类型和编码。']]) {
    await act(async () => { await i18n.changeLanguage(language) })
    expect(await screen.findByText(summary)).toBeVisible()
    expect(input).toHaveValue('zz')
    expect(screen.getByRole('textbox').closest('label')).toHaveTextContent('Authored plaintext')
  }
})

it('renders its own copy for a retired declaration while preserving source diagnostics', async () => {
  const invalidLesson = `${lesson.replace('  - id: experiment', '  - id: experiment\n    presentation: {kind: block-cipher, algorithm: AES, variant: 128, direction: encrypt}')}`
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: invalidLesson, locale: content } },
    })),
  })
  await i18n.changeLanguage('zh-CN')
  render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
    <LearningPage />
  </OverlaysProvider></MemoryRouter></ApolloProvider>)
  expect(await screen.findByText(/lesson.v1-feature-in-v2:/)).toHaveTextContent('此功能已随课程版本 v1 停用。请参阅 docs/MIGRATION-v2.md 了解版本 2 的可用写法。')
  for (const [language, summary] of [
    ['en-US', 'This feature was retired with Lesson schema v1. See docs/MIGRATION-v2.md for the supported version 2 form.'],
    ['fr-FR', 'This feature was retired with Lesson schema v1. See docs/MIGRATION-v2.md for the supported version 2 form.'],
    ['zh-CN', '此功能已随课程版本 v1 停用。请参阅 docs/MIGRATION-v2.md 了解版本 2 的可用写法。'],
  ]) {
    await act(async () => { await i18n.changeLanguage(language) })
    expect(await screen.findByText(/lesson.v1-feature-in-v2:/)).toHaveTextContent(summary)
  }
})

it.each([
  { constant: '{kind: table, entryBits: 0, value: []}', code: 'table.entry-bits-out-of-range', detail: 'Table entryBits must be from 1 through 16.', chinese: '表项位宽必须在 1 到 16 位之间。', english: 'Table entry width must be from 1 through 16 bits.' },
  { constant: '{kind: table, entryBits: 1, value: [0]}', code: 'table.length-mismatch', detail: 'Table length does not match entryBits.', chinese: '表长度与表项位宽不匹配。', english: 'Table length does not match its entry width.' },
  { constant: '{kind: table, entryBits: 1, value: [0, 2]}', code: 'table.entry-out-of-range', detail: 'Table entry is out of range.', chinese: '表项超出声明的位宽。', english: 'A table entry is outside its declared bit width.' },
  { constant: '{type: {family: bits, size: 4}, encoding: hex, value: "0x5"}', code: 'lesson.unknown-constant', detail: 'Parameter references an unknown constant.', chinese: '引用的常量未声明。', english: 'The referenced constant is not declared.' },
])('presents $code summaries while retaining original compiler diagnostics', async ({ constant, code, detail, chinese, english }) => {
  const invalidLesson = `version: 2
id: locale-split
default_locale: en-US
constants:
  lookup: ${constant}
inputs: {}
graphs:
  source:
    nodes:
      - {id: value, operation: core.source@1, parameters: {type: {family: bits, size: 4}, value: {constant: missing}}}
    outputs: [{node: value, port: value}]
steps: [{id: intro, prose: intro}]
`
  const documents = { lesson: invalidLesson, locales: { 'en-US': content } }
  const compiled = compileLesson(documents)
  expect(compiled.ok).toBe(false)
  if (compiled.ok) throw new Error('Expected invalid Lesson')
  expect(compiled.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code, message: detail, path: expect.any(String), details: expect.any(Object), span: expect.objectContaining({ file: 'lesson.yaml' }) })]))
  const original = structuredClone(compiled.diagnostics)
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink((operation) => of({ data: operation.operationName === 'LearningCatalog'
      ? { learning: { lessonCategories: [] } }
      : { lessonDocuments: { lesson: invalidLesson, locale: content } },
    })),
  })
  await i18n.changeLanguage('zh-CN')
  render(<ApolloProvider client={client}><MemoryRouter initialEntries={['/learning/locale-split']}><OverlaysProvider>
    <LearningPage />
  </OverlaysProvider></MemoryRouter></ApolloProvider>)
  for (const [language, summary] of [['zh-CN', chinese], ['en-US', english], ['fr-FR', english], ['zh-CN', chinese]]) {
    await act(async () => { await i18n.changeLanguage(language) })
    for (const row of await screen.findAllByText((text) => text.startsWith(`${code}:`))) expect(row).toHaveTextContent(summary)
    const browser = createBrowserLessonSession(documents, language, i18n.getFixedT(language, 'translations'))
    expect(browser.ok).toBe(false)
    if (browser.ok) throw new Error('Expected invalid Lesson')
    expect(browser.diagnostics).toEqual(original)
  }
  expect(compiled.diagnostics).toEqual(original)
})
