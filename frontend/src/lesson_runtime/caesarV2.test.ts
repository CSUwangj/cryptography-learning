import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse, stringify } from 'yaml'
import { executeWorkerRequest, type WorkerRequest } from '../crypto_graph'
import { visualizerCatalog } from '../visualizers'
import { i18n } from '../app'
import { createBrowserLessonSession, validateLessonDocuments } from './index'
import { caesarV2Documents } from '../../demos/caesarLesson'
import { classicalV2Documents } from '../../demos/classicalV2Lessons'

class LocalWorker extends EventTarget {
  postMessage(request: WorkerRequest): void {
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: executeWorkerRequest(request) })))
  }
  terminate(): void {}
}
afterEach(() => vi.unstubAllGlobals())

describe('v2 Caesar Lesson (#145)', () => {
  it('executes a declared classical view with its custom alphabet through the Lesson session', async () => {
    vi.stubGlobal('Worker', LocalWorker)
    const created = createBrowserLessonSession(caesarV2Documents, 'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
    const session = created.value
    try {
      const result = await session.next()
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
      expect(result.value.snapshots.rotate.outputs['rotated.text']).toMatchObject({ symbols: [...'βγ😀 ?'] })
      expect(result.value.executionIdentities.rotate).toBeDefined()
      expect(session.lesson.steps[1].visualizer?.id).toBe('classical-cipher@1')
    } finally {
      session.dispose()
    }
  })

  it.each([
    [-1, '😀αγ ?'],
    [-6, '😀αγ ?'],
    [Number.MAX_SAFE_INTEGER, 'βγ😀 ?'],
    [Number.MIN_SAFE_INTEGER, '😀αγ ?'],
  ])('retains signed shift %s and replaces the current result without mutating its predecessor', async (shift, expected) => {
    vi.stubGlobal('Worker', LocalWorker)
    const created = createBrowserLessonSession(caesarV2Documents, 'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
    const session = created.value
    try {
      const first = await session.next()
      if (!first.ok) throw new Error(JSON.stringify(first.diagnostics))
      expect(session.setInput('rotation', String(shift)).ok).toBe(true)
      expect(session.state().snapshots).toEqual({})
      const replacement = await session.enter()
      if (!replacement.ok) throw new Error(JSON.stringify(replacement.diagnostics))
      expect(replacement.value.inputs.rotation).toMatchObject({ value: shift })
      expect(replacement.value.snapshots.rotate.outputs['rotated.text']).toMatchObject({ symbols: [...String(expected)] })
      expect(replacement.value.executionIdentities.rotate).not.toBe(first.value.executionIdentities.rotate)
      expect(first.value.snapshots.rotate.outputs['rotated.text']).toMatchObject({ symbols: [...'βγ😀 ?'] })
    } finally {
      session.dispose()
    }
  })

  it('preserves Strict diagnostics and safe-integer input validation', async () => {
    vi.stubGlobal('Worker', LocalWorker)
    const created = createBrowserLessonSession(caesarV2Documents, 'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
    const session = created.value
    try {
      session.setInput('policy', 'strict')
      const strict = await session.next()
      expect(strict.ok && strict.value.executionDiagnostics.rotate).toMatchObject({ code: 'cipher.unmapped-symbol', details: { symbol: ' ', index: 3, strict: true } })
      expect(session.setInput('rotation', '1.5')).toMatchObject({ ok: false, diagnostics: [{ code: 'cipher.invalid-key' }] })
    } finally {
      session.dispose()
    }
  })

  it('supports a fixed example with no editable inputs or input Step', async () => {
    vi.stubGlobal('Worker', LocalWorker)
    const lesson = parse(caesarV2Documents.lesson)
    for (const [id, input] of Object.entries(lesson.inputs) as [string, { type: unknown, encoding: string, default: unknown }][]) {
      lesson.constants[id] = { type: input.type, encoding: input.encoding, value: input.default }
    }
    lesson.inputs = {}
    lesson.steps.shift()
    for (const bindings of [lesson.steps[0].execute.bindings, lesson.steps[0].visualizer.bindings]) {
      for (const [port, reference] of Object.entries(bindings) as [string, { input?: string }][]) {
        if (reference.input) bindings[port] = { constant: reference.input }
      }
    }
    const created = createBrowserLessonSession({ ...caesarV2Documents, lesson: stringify(lesson) }, 'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
    try {
      const result = await created.value.enter()
      expect(result.ok && result.value.snapshots.rotate.outputs['rotated.text']).toMatchObject({ symbols: [...'βγ😀 ?'] })
      expect(created.value.state().inputs).toEqual({})
    } finally {
      created.value.dispose()
    }
  })
})

it('validates public same-Step editor declarations and captures the edited alphabet in real execution', async () => {
  vi.stubGlobal('Worker', LocalWorker)
  const lesson = parse(caesarV2Documents.lesson)
  const [prompts, execution] = lesson.steps
  execution.inputs = prompts.inputs
  execution.edit_alphabet = { mapping: 'custom', prompt: 'message' }
  lesson.steps = [execution]
  const documents = { ...caesarV2Documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) }
  const created = createBrowserLessonSession(documents, 'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  try {
    await session.enter()
    expect(session.state().snapshots.rotate.outputs['rotated.text']).toMatchObject({ symbols: [...'βγ😀 ?'] })
    expect(session.setAlphabet('αβδγ😀').ok).toBe(true)
    expect(session.state().snapshots.rotate).toBeUndefined()
    await session.enter()
    expect(session.state().snapshots.rotate.outputs['rotated.text']).toMatchObject({ symbols: [...'βδγ ?'] })
    expect(session.state().alphabetDrafts.rotate).toBe('αβδγ😀')
    session.setAlphabet(' αβδγ😀')
    await session.enter()
    expect(session.state().snapshots.rotate.outputs['rotated.text']).toMatchObject({ symbols: [...'βδγα?'] })
    expect(session.state().alphabetDrafts.rotate).toBe(' αβδγ😀')
  } finally {
    session.dispose()
  }
})

it.each(['snapshot', 'diagnostic'] as const)('keeps the previous result when a superseded %s arrives for an invalid draft', async (kind) => {
  const requests: (() => void)[] = []
  class ControlledWorker extends LocalWorker {
    postMessage(request: WorkerRequest): void {
      requests.push(() => {
        const data = kind === 'diagnostic' && requests.length === 2
          ? { requestId: request.requestId, kind, diagnostics: [{ code: 'execution.worker-error', details: {}, message: 'Test diagnostic', path: 'request' }] }
          : executeWorkerRequest(request)
        this.dispatchEvent(new MessageEvent('message', { data }))
      })
    }
  }
  vi.stubGlobal('Worker', ControlledWorker)
  const lesson = parse(caesarV2Documents.lesson)
  const [prompts, execution] = lesson.steps
  execution.inputs = prompts.inputs
  execution.edit_alphabet = { mapping: 'custom', prompt: 'message' }
  lesson.steps = [execution, { id: 'notes', prose: 'message' }]
  const created = createBrowserLessonSession({ ...caesarV2Documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) },
    'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  try {
    const initial = session.enter()
    requests[0]()
    await initial
    const first = session.state().snapshots.rotate
    session.setInput('rotation', '-1')
    const superseded = session.enter()
    requests[1]()
    session.setAlphabet('αα')
    await session.enter()
    expect((await superseded).ok).toBe(false)
    expect(session.state().executionDiagnostics.rotate).toBeUndefined()
    expect(session.state().alphabetDiagnostics.rotate.code).toBe('duplicate-alphabet-symbol')
    expect(session.state().snapshots.rotate).toBeUndefined()
    expect(session.state().classicalResults.rotate.snapshot).toBe(first)
    expect(requests).toHaveLength(2)
    expect((await session.next()).ok && session.state().stepId).toBe('notes')
    await session.previous()
    expect(session.state().alphabetDrafts.rotate).toBe('αα')
    expect(requests).toHaveLength(2)
    for (const invalid of ['', '😀']) {
      session.setAlphabet(invalid)
      await session.enter()
      expect(session.state().alphabetDiagnostics.rotate.code).toBe('invalid-alphabet-mapping')
      expect(requests).toHaveLength(2)
    }

    session.setAlphabet('αβδγ😀')
    const later = session.enter()
    requests[2]()
    session.setInput('rotation', '2')
    const latest = session.enter()
    requests[3]()
    expect((await later).ok).toBe(false)
    expect((await latest).ok).toBe(true)
    expect(session.state().snapshots.rotate.outputs['rotated.text']).toMatchObject({ symbols: [...'δγ😀 ?'] })
  } finally {
    session.dispose()
  }
})

it.each([
  ['vigenere', 'key', 'βγ', 'cipher.invalid-vigenere-key', 'βδ'],
  ['substitution', 'key', '😀γδαβ', 'cipher.invalid-substitution-key', '😀δαβ'],
  ['affine', 'a', '2', 'cipher.invalid-affine-key', '3'],
] as const)('revalidates the exact %s operand when only the alphabet changes', async (kind, input, draft, code, correction) => {
  let executions = 0
  class CountingWorker extends LocalWorker {
    postMessage(request: WorkerRequest): void {
      executions += 1
      super.postMessage(request)
    }
  }
  vi.stubGlobal('Worker', CountingWorker)
  const documents = classicalV2Documents(kind)
  const lesson = parse(documents.lesson)
  const [prompts, execution] = lesson.steps
  lesson.inputs.message.default = 'αβ'
  execution.inputs = prompts.inputs
  execution.edit_alphabet = { mapping: 'custom', prompt: 'message' }
  lesson.steps = [execution]
  const created = createBrowserLessonSession({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) },
    'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  try {
    session.setInput(input, draft)
    await session.enter()
    const first = session.state().snapshots.encrypt
    expect(first).toBeDefined()
    session.setAlphabet('αβδ😀')
    await session.enter()
    expect(session.state().inputDiagnostics[input]?.code).toBe(code)
    expect(session.state().inputDrafts[input]).toBe(draft)
    expect(session.state().inputs.message).toMatchObject({ symbols: ['α', 'β'] })
    expect(session.state().classicalResults.encrypt.snapshot).toBe(first)
    expect(executions).toBe(1)
    session.setInput(input, correction)
    await session.enter()
    expect(session.state().snapshots.encrypt).toBeDefined()
    expect(session.state().inputDiagnostics[input]).toBeUndefined()
    expect(executions).toBe(2)
  } finally {
    session.dispose()
  }
})

it.each(['shared Rows edit', 'Next during a pending key edit'] as const)('refreshes the prerequisite of a composed execution after a %s', async (trigger) => {
  const transposition = trigger === 'shared Rows edit'
  const documents = classicalV2Documents(transposition ? 'transposition' : 'vigenere', true)
  const lesson = parse(documents.lesson)
  const legacy = parse(classicalV2Documents(transposition ? 'transposition' : 'vigenere').lesson)
  lesson.constants = legacy.constants
  const [source] = lesson.steps
  const dependent = legacy.steps[2]
  lesson.inputs.message.default = transposition ? 'ABCDE' : 'αβ'
  if (transposition) {
    delete source.inputs
    dependent.inputs = [{ input: 'rows', prompt: 'rows' }]
  }
  lesson.steps = [source, dependent]

  const requests: { request: WorkerRequest, deliver: () => void }[] = []
  let hold = false
  class ControlledWorker extends LocalWorker {
    postMessage(request: WorkerRequest): void {
      const deliver = () => super.postMessage(request)
      requests.push({ request, deliver })
      if (!hold) deliver()
    }
  }
  vi.stubGlobal('Worker', ControlledWorker)
  const created = createBrowserLessonSession({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) },
    'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  try {
    await session.enter()
    expect(session.state().snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: [...(transposition ? 'ADBEC' : 'βδ')] })
    const seen = requests.length
    if (transposition) {
      await session.next()
      const beforeInvalidDraft = requests.length
      const previous = session.state().snapshots.decrypt
      for (const rows of ['1', '']) {
        session.setInput('rows', rows)
        await session.enter()
        const invalid = session.state()
        expect(invalid.inputDrafts.rows).toBe(rows)
        expect(invalid.inputDiagnostics.rows?.code).toBe('cipher.invalid-transposition-rows')
        expect(invalid.executionDiagnostics.encrypt).toBeUndefined()
        expect(invalid.executionDiagnostics.decrypt).toBeUndefined()
        expect(invalid.snapshots.decrypt).toBeUndefined()
        expect(invalid.classicalResults.decrypt.snapshot).toBe(previous)
        expect(requests).toHaveLength(beforeInvalidDraft)
      }
      session.setInput('rows', '2')
      await session.enter()
    } else {
      session.setInput('key', 'γβ')
      hold = true
      const pending = session.enter()
      const advance = session.next()
      hold = false
      requests.at(-1)!.deliver()
      expect((await pending).ok).toBe(true)
      expect((await advance).ok).toBe(true)
    }
    const state = session.state()
    expect(state.stepId).toBe('decrypt')
    expect(state.executionDiagnostics.decrypt).toBeUndefined()
    const ciphertext = transposition ? 'ACEBD' : 'γγ'
    expect(state.snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: [...ciphertext] })
    expect(state.snapshots.decrypt.outputs['cipher.text']).toMatchObject({ symbols: [...(transposition ? 'ABCDE' : 'αβ')] })
    const last = requests.at(-1)?.request
    expect(last?.kind === 'execute' && last.payload.inputs?.['message.value']).toMatchObject({ symbols: [...ciphertext] })
    expect(requests.slice(seen)).toHaveLength(transposition ? 3 : 2)
  } finally {
    session.dispose()
  }
})

it('executes a fixed Step named constructor without an inherited draft or diagnostic', async () => {
  vi.stubGlobal('Worker', LocalWorker)
  const documents = classicalV2Documents('transposition')
  const lesson = parse(documents.lesson)
  const fixed = lesson.steps[1]
  const stepId: string = 'constructor'
  fixed.id = stepId
  lesson.steps = [fixed]
  const created = createBrowserLessonSession({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) },
    'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  try {
    const result = await session.enter()
    expect(result.ok && result.value.snapshots[stepId]?.outputs['cipher.text']).toMatchObject({ symbols: [...'😀B C😀'] })
    const state = session.state()
    expect(state.alphabetDiagnostics[stepId]).toBeUndefined()
    expect(state.alphabetDrafts[stepId]).toBeUndefined()
    expect(state.executionDiagnostics[stepId]).toBeUndefined()
    expect(state.comparisons[stepId]).toBeUndefined()
  } finally {
    session.dispose()
  }
})

it('edits the alphabet under the existing operand byte limit', async () => {
  vi.stubGlobal('Worker', LocalWorker)
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'α'
  lesson.limits = { inputBytes: 11 }
  const created = createBrowserLessonSession({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) },
    'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  try {
    await session.enter()
    expect(session.state().snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: ['β'] })
    expect(session.setAlphabet('αδγβ😀').ok).toBe(true)
    await session.enter()
    expect(session.state().snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: ['δ'] })

    session.setInput('message', 'αβ')
    await session.enter()
    expect(session.state().snapshots.encrypt).toBeUndefined()
    expect(session.state().executionDiagnostics.encrypt).toMatchObject({ code: 'execution.input-limit' })
  } finally {
    session.dispose()
  }
})

it.each(['equality check', 'read-only presentation'] as const)('finishes the current edit before Next opens its %s consumer', async (consumer) => {
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'αβ'
  lesson.constants.expected = { type: lesson.inputs.message.type, encoding: 'text', value: 'γδ' }
  lesson.constants['inspect-rotation'] = { type: lesson.inputs.rotation.type, encoding: 'integer', value: -1 }
  lesson.graphs.inspect = structuredClone(lesson.graphs.cipher)
  lesson.graphs.inspect.nodes.at(-1).id = 'inspect-cipher'
  lesson.graphs.inspect.outputs[0].node = 'inspect-cipher'
  const [source] = lesson.steps
  const check = consumer === 'equality check'
  lesson.steps = [source, check ? {
    id: 'inspect',
    check: {
      kind: 'equal', actual: { step: 'encrypt', output: 'cipher.text' }, expected: { constant: 'expected' },
      feedback: { match: 'message', mismatch: 'rotation' },
    },
  } : {
    id: 'inspect',
    execute: { graph: 'inspect', bindings: {
      ...source.execute.bindings, 'rotation.value': { constant: 'inspect-rotation' },
    } },
    visualizer: structuredClone(source.visualizer),
  }]
  let deliver: (() => void) | undefined
  let hold = false
  let requests = 0
  class ControlledWorker extends LocalWorker {
    postMessage(request: WorkerRequest): void {
      requests += 1
      if (hold) deliver = () => super.postMessage(request)
      else super.postMessage(request)
    }
  }
  vi.stubGlobal('Worker', ControlledWorker)
  const created = createBrowserLessonSession({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) },
    'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  try {
    await session.enter()
    await session.next()
    const inspect = session.state().snapshots.inspect
    if (!check) expect(inspect.outputs['inspect-cipher.text']).toMatchObject({ symbols: ['😀', 'α'] })
    await session.previous()
    expect(session.state().snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: ['β', 'γ'] })
    session.setInput('rotation', '2')
    hold = true
    const pending = session.enter()
    const beforeNext = requests
    const next = session.next()
    deliver!()
    await next
    const state = session.state()
    expect(state.stepId).toBe('inspect')
    if (check) expect(state.checkResults.inspect).toMatchObject({ kind: 'equal', matched: true, feedback: 'message' })
    else expect(state.snapshots.inspect).toBe(inspect)
    expect(state.snapshots.encrypt?.outputs['cipher.text']).toMatchObject({ symbols: ['γ', 'δ'] })
    expect(state.classicalResults.encrypt.inputs['rotation.value']).toMatchObject({ value: 2 })
    expect(requests).toBe(beforeNext)
    expect((await pending).ok).toBe(true)

    await session.previous()
    session.setInput('rotation', '3')
    const second = session.enter()
    const superseded = session.next()
    const old = deliver!
    if (check) {
      session.setInput('rotation', '')
      await session.enter()
      old()
      expect(session.state().inputDiagnostics.rotation?.code).toBe('cipher.invalid-key')
      expect(session.state().snapshots.encrypt).toBeUndefined()
      expect(session.state().classicalResults.encrypt.snapshot.outputs['cipher.text']).toMatchObject({ symbols: ['γ', 'δ'] })
    } else {
      const back = session.previous()
      const replacement = deliver!
      old()
      replacement()
      await back
      expect(session.state().snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: ['δ', '😀'] })
    }
    expect((await second).ok).toBe(false)
    expect(await superseded).toMatchObject({ ok: false, diagnostics: [{ code: 'lesson.execution-cancelled' }] })
    expect(session.state().stepId).toBe('encrypt')
  } finally {
    session.dispose()
  }
})

it('restores the earlier equality operand after a settled edit of the shared message', async () => {
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'αβ'
  lesson.constants.expected = { type: lesson.inputs.message.type, encoding: 'text', value: 'γδ' }
  lesson.constants['edit-rotation'] = { type: lesson.inputs.rotation.type, encoding: 'integer', value: -1 }
  const [edit] = lesson.steps
  const producer = structuredClone(edit)
  delete producer.inputs
  delete producer.edit_alphabet
  edit.id = 'edit'
  edit.inputs = [{ input: 'message', prompt: 'message' }]
  edit.execute.bindings['rotation.value'] = { constant: 'edit-rotation' }
  edit.visualizer.bindings.ciphertext.step = edit.id
  edit.visualizer.bindings.trace.step = edit.id
  lesson.steps = [producer, edit, {
    id: 'verify',
    check: {
      kind: 'equal', actual: { step: 'encrypt', output: 'cipher.text' }, expected: { constant: 'expected' },
      feedback: { match: 'message', mismatch: 'rotation' },
    },
  }]
  const dispatch = vi.spyOn(LocalWorker.prototype, 'postMessage')
  vi.stubGlobal('Worker', LocalWorker)
  const created = createBrowserLessonSession({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) },
    'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  try {
    await session.enter()
    await session.next()
    await session.next()
    expect(session.state().checkResults.verify).toMatchObject({ kind: 'equal', matched: false })
    await session.previous()
    session.setInput('message', 'βγ')
    await session.enter()
    expect(session.state().snapshots.edit.outputs['cipher.text']).toMatchObject({ symbols: ['α', 'β'] })
    expect(session.state().snapshots.encrypt).toBeUndefined()
    dispatch.mockClear()
    await session.next()
    const state = session.state()
    expect(state.stepId).toBe('verify')
    expect(state.checkResults.verify).toMatchObject({ kind: 'equal', matched: true, feedback: 'message' })
    expect(state.snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: ['γ', 'δ'] })
    expect(state.classicalResults.encrypt.inputs['rotation.value']).toMatchObject({ value: 1 })
    expect(dispatch).toHaveBeenCalledTimes(1)
  } finally {
    dispatch.mockRestore()
    session.dispose()
  }
})

it('updates Verify on Previous using the Encrypt result already refreshed by the shared Rows edit', async () => {
  const documents = classicalV2Documents('transposition', true)
  const lesson = parse(documents.lesson)
  const fixed = parse(classicalV2Documents('transposition').lesson)
  lesson.inputs.message.default = 'ABCDE'
  lesson.constants = { ...fixed.constants, expected: { type: lesson.inputs.message.type, encoding: 'text', value: 'ACEBD' } }
  const [, encrypt, decrypt] = fixed.steps
  decrypt.inputs = [{ input: 'rows', prompt: 'rows' }]
  lesson.steps = [encrypt, {
    id: 'verify',
    check: {
      kind: 'equal', actual: { step: 'encrypt', output: 'cipher.text' }, expected: { constant: 'expected' },
      feedback: { match: 'message', mismatch: 'rows' },
    },
  }, decrypt]
  const composed = { ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) }
  expect(validateLessonDocuments(composed, visualizerCatalog)).toMatchObject({ ok: true })
  const created = createBrowserLessonSession(composed, 'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  const dispatch = vi.spyOn(LocalWorker.prototype, 'postMessage')
  vi.stubGlobal('Worker', LocalWorker)
  try {
    await session.enter()
    expect(session.state().snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: [...'ADBEC'] })
    await session.next()
    expect(session.state().checkResults.verify).toMatchObject({ kind: 'equal', matched: false, feedback: 'rows' })
    await session.next()
    dispatch.mockClear()
    session.setInput('rows', '2')
    await session.enter()
    const refreshed = session.state().snapshots
    expect(refreshed.encrypt.outputs['cipher.text']).toMatchObject({ symbols: [...'ACEBD'] })
    expect(refreshed.decrypt.outputs['cipher.text']).toMatchObject({ symbols: [...'ABCDE'] })
    expect(dispatch).toHaveBeenCalledTimes(2)
    const back = await session.previous()
    expect(back.stepId).toBe('verify')
    expect(back.snapshots.encrypt).toBe(refreshed.encrypt)
    expect(back.checkResults.verify).toMatchObject({ kind: 'equal', matched: true, feedback: 'message' })
    await session.previous()
    await session.next()
    expect(session.state().checkResults.verify).toMatchObject({ kind: 'equal', matched: true })
    expect(dispatch).toHaveBeenCalledTimes(2)
  } finally {
    dispatch.mockRestore()
    session.dispose()
  }
})

it('preflights an affected fixed Step reached by Next after a valid edit on an independent graph', async () => {
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  lesson.inputs.message.default = 'αβ'
  lesson.constants['fixed-message'] = { type: lesson.inputs.message.type, encoding: 'text', value: 'α?' }
  const [edit] = lesson.steps
  const fixed = structuredClone(edit)
  fixed.id = 'fixed'
  delete fixed.inputs
  delete fixed.edit_alphabet
  fixed.execute.bindings['message.value'] = { constant: 'fixed-message' }
  fixed.visualizer.bindings.plaintext = { constant: 'fixed-message' }
  fixed.visualizer.bindings.ciphertext.step = fixed.id
  fixed.visualizer.bindings.trace.step = fixed.id
  lesson.steps = [edit, fixed, { id: 'notes', prose: 'session' }]
  const created = createBrowserLessonSession({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) },
    'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
  if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
  const session = created.value
  const dispatch = vi.spyOn(LocalWorker.prototype, 'postMessage')
  vi.stubGlobal('Worker', LocalWorker)
  try {
    await session.enter()
    session.setInput('policy', 'strict')
    await session.enter()
    expect(session.state().snapshots.encrypt.outputs['cipher.text']).toMatchObject({ symbols: [...'βγ'] })
    expect(session.state().inputDiagnostics.policy).toBeUndefined()
    dispatch.mockClear()
    await session.next()
    expect(session.state().stepId).toBe('fixed')
    expect(session.state().executionDiagnostics.fixed?.code).toBe('cipher.unmapped-symbol')
    expect(session.state().snapshots.fixed).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
    await session.next()
    expect(session.state().stepId).toBe('notes')
    expect(dispatch).not.toHaveBeenCalled()
  } finally {
    dispatch.mockRestore()
    session.dispose()
  }
})
