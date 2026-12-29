import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { i18n } from '../app'
import { executeWorkerRequest, hex, type BitsValue, type CryptoValue, type WorkerRequest } from '../crypto_graph'
import { visualizerCatalog } from '../visualizers'
import {
  compileLesson,
  createBrowserLessonSession,
  validateLessonDocuments,
  type LessonDocuments,
  type LessonValueReference,
} from './index'

class LocalWorker extends EventTarget {
  postMessage(request: WorkerRequest): void {
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: executeWorkerRequest(request) })))
  }

  terminate(): void {}
}

const repository = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const documentsAt = (path: string): LessonDocuments => {
  const file = join(repository, path)
  const locales = path.endsWith('/lesson.yaml') ? join(dirname(file), 'locales') : file.replace('.yaml', '-locales')
  return {
    lesson: readFileSync(file, 'utf8'),
    locales: Object.fromEntries(readdirSync(locales).map((name) => [name.replace('.yaml', ''), readFileSync(join(locales, name), 'utf8')])),
  }
}

const compiledAt = (path: string) => {
  const compiled = compileLesson(documentsAt(path), visualizerCatalog)
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics))
  return compiled.value
}

const referenceValue = (lesson: ReturnType<typeof compiledAt>, reference: LessonValueReference): CryptoValue => {
  if ('input' in reference) return lesson.inputs[reference.input].default
  if ('constant' in reference) return lesson.constants[reference.constant]
  throw new Error('Expected a Lesson input or constant reference.')
}

describe('Public Lesson coexistence (#113)', () => {
  it.each([
    'baseline/content/lessons/aes-128-comparison-demo/lesson.yaml',
    'baseline/content/lessons/aes-128-demo/lesson.yaml',
    'baseline/content/lessons/classical-substitution/lesson.yaml',
    'baseline/content/lessons/fallback-xor/lesson.yaml',
    'baseline/content/lessons/xor-intro/lesson.yaml',
    'frontend/src/lesson_runtime/fixture/lesson.yaml',
    'frontend/src/lesson_runtime/fixture/transposition/lesson.yaml',
    'frontend/src/lesson_runtime/fixture/aes128-v2.yaml',
    'frontend/src/lesson_runtime/fixture/aes192-v2.yaml',
    'frontend/src/lesson_runtime/fixture/aes256-v2.yaml',
    'frontend/src/lesson_runtime/fixture/overlay-three-anchor-v2.yaml',
    'frontend/src/lesson_runtime/fixture/teaching-spn-v2.yaml',
  ])('compiles the retained v2 root %s without notices', (path) => {
    const documents = documentsAt(path)
    expect(documents.lesson).toMatch(/^version: 2$/m)
    const compiled = compileLesson(documents, visualizerCatalog)
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics))
    expect(compiled.value.notices).toEqual([])
    for (const graph of Object.values(compiled.value.graphs)) expect(graph.graph.schema).toBe(2)
  })

  it('keeps the deliberately malformed public Lesson invalid', () => {
    const lesson = readFileSync(join(repository, 'baseline/content/lessons/malformed-yaml/lesson.yaml'), 'utf8')
    expect(compileLesson({ lesson, locales: {} }, visualizerCatalog)).toMatchObject({
      ok: false, diagnostics: [expect.objectContaining({ code: 'lesson.yaml-syntax', path: '' })],
    })
  })

  it.each(['version: 2\n', ''])('rejects retired graph traceLevel under root %j', (version) => {
    const documents = documentsAt('frontend/src/lesson_runtime/fixture/lesson.yaml')
    const lesson = documents.lesson.replace('version: 2\n', version).replace('  xor:\n', '  xor:\n    traceLevel: summary\n')
    expect(compileLesson({ ...documents, lesson }, visualizerCatalog)).toMatchObject({
      ok: false, diagnostics: expect.arrayContaining([
        expect.objectContaining({ code: 'lesson.v1-feature-in-v2', path: 'graphs.xor.traceLevel' }),
      ]),
    })
  })

  it('dry-runs and executes the converted baseline AES-128 Lesson with FIPS outputs and schedule overlay bindings', () => {
    const path = 'baseline/content/lessons/aes-128-demo/lesson.yaml'
    const documents = documentsAt(path)
    expect(validateLessonDocuments(documents, visualizerCatalog)).toMatchObject({
      ok: true,
      diagnostics: [],
      notices: [],
      dryRun: { steps: [{ id: 'enter-input' }, { id: 'expand-key' }, { id: 'encrypt' }, { id: 'decrypt' }] },
    })
    const lesson = compiledAt(path)
    expect(lesson.steps.map((step) => [step.id, step.presentation?.kind])).toEqual([
      ['enter-input', undefined],
      ['expand-key', 'spn-cipher'],
      ['encrypt', 'spn-cipher'],
      ['decrypt', 'spn-cipher'],
    ])
    expect(lesson.steps[1].presentation).toMatchObject({ kind: 'spn-cipher', mode: 'key-expansion', algorithm: 'AES', variant: 128 })
    expect(lesson.steps[2].presentation).toMatchObject({ kind: 'spn-cipher', direction: 'encrypt', algorithm: 'AES', variant: 128 })
    expect(lesson.steps[3].presentation).toMatchObject({ kind: 'spn-cipher', direction: 'decrypt', algorithm: 'AES', variant: 128 })
    expect(lesson.steps[2].overlay).toMatchObject({
      step: 'expand-key',
      anchors: Array.from({ length: 11 }, (_, round) => ({ cipherRow: `round-key-${round}.value`, scheduleRow: `round-key-${round}.value`, round })),
    })
    expect(lesson.steps[3].overlay).toMatchObject({
      step: 'expand-key',
      anchors: Array.from({ length: 11 }, (_, index) => ({ cipherRow: `round-key-${10 - index}.value`, scheduleRow: `round-key-${10 - index}.value`, round: 10 - index })),
    })

    const schedule = executeWorkerRequest({
      requestId: 'baseline-aes-schedule',
      kind: 'execute',
      payload: { graph: lesson.graphs.schedule.graph, inputs: { 'key.value': lesson.inputs.key.default } },
    })
    expect(schedule.kind).toBe('snapshot')
    if (schedule.kind !== 'snapshot') throw new Error(JSON.stringify(schedule))
    expect(hex(schedule.snapshot.outputs['round-key-1.value'] as BitsValue)).toBe('0xd6aa74fdd2af72fadaa678f1d6ab76fe')
    expect(hex(schedule.snapshot.outputs['round-key-10.value'] as BitsValue)).toBe('0x13111d7fe3944a17f307a78b4d2b30c5')
    const roundKeys = Object.fromEntries(Array.from({ length: 11 }, (_, round) => [
      `round-key-${round}.value`, schedule.snapshot.outputs[`round-key-${round}.value`],
    ]))
    const encrypted = executeWorkerRequest({
      requestId: 'baseline-aes-encrypt',
      kind: 'execute',
      payload: { graph: lesson.graphs.cipher.graph, inputs: { ...roundKeys, 'plaintext.value': lesson.inputs.plaintext.default } },
    })
    expect(encrypted.kind).toBe('snapshot')
    if (encrypted.kind !== 'snapshot') throw new Error(JSON.stringify(encrypted))
    expect(hex(encrypted.snapshot.outputs['add-round-key-10.value'] as BitsValue)).toBe('0x69c4e0d86a7b0430d8cdb78070b4c55a')
    const decrypted = executeWorkerRequest({
      requestId: 'baseline-aes-decrypt',
      kind: 'execute',
      payload: { graph: lesson.graphs.decrypt.graph, inputs: { ...roundKeys, 'ciphertext.value': lesson.inputs.ciphertext.default } },
    })
    expect(decrypted.kind).toBe('snapshot')
    if (decrypted.kind !== 'snapshot') throw new Error(JSON.stringify(decrypted))
    expect(hex(decrypted.snapshot.outputs['add-round-key-0.value'] as BitsValue)).toBe('0x00112233445566778899aabbccddeeff')
  })

  it('dry-runs and executes the converted baseline AES comparison with v2 sources and measurement', () => {
    const path = 'baseline/content/lessons/aes-128-comparison-demo/lesson.yaml'
    const documents = documentsAt(path)
    expect(validateLessonDocuments(documents, visualizerCatalog)).toMatchObject({
      ok: true,
      diagnostics: [],
      notices: [],
      dryRun: { steps: [{ id: 'compare-plaintext' }, { id: 'compare-key' }, { id: 'compare-ciphertext' }, { id: 'compare-decrypt-key' }] },
    })
    const lesson = compiledAt(path)
    expect(lesson.steps.map((step) => [step.id, step.visualizer?.compare?.kind, step.visualizer?.compare?.traceLevel])).toEqual([
      ['compare-plaintext', 'avalanche', 'detail'],
      ['compare-key', 'generic', 'detail'],
      ['compare-ciphertext', 'generic', 'detail'],
      ['compare-decrypt-key', 'generic', 'detail'],
    ])
    const compare = lesson.steps[0].visualizer!.compare!
    expect(compare).toMatchObject({ kind: 'avalanche', sources: ['plaintext'], graph: 'encrypt', traceLevel: 'detail' })
    const graph = lesson.graphs[compare.graph]
    const side = (variant: 'baseline' | 'changed') => Object.fromEntries(Object.entries(compare.bindings).map(([source, binding]) => [
      `${source}.value`, referenceValue(lesson, binding[variant]),
    ]))
    const response = executeWorkerRequest({
      requestId: 'baseline-aes-comparison',
      kind: 'compare',
      payload: { left: { graph: graph.graph, inputs: side('baseline') }, right: { graph: graph.graph, inputs: side('changed') } },
    })
    expect(response.kind).toBe('comparison')
    if (response.kind !== 'comparison') throw new Error(JSON.stringify(response))
    expect(response.comparison.traceLevel).toBe('detail')
    expect(response.comparison.checkpoints.find((checkpoint) => checkpoint.path === 'plaintext.value')).toMatchObject({
      complete: true, changedBits: 1,
    })
    const final = response.comparison.checkpoints.find((checkpoint) => checkpoint.path === 'cipher-10-add-round-key.value')
    expect(final).toMatchObject({ complete: true, changedBits: 65, ratio: 65 / 128 })
    if (!final?.complete) throw new Error('Expected the final AES ciphertext checkpoint.')
    expect(hex(final.left)).toBe('0x69c4e0d86a7b0430d8cdb78070b4c55a')
    expect(hex(final.right)).toBe('0xc4b6cc20a1961062ee8104adb441b569')
  })

  it('preserves AES comparison key and decryption bindings through a Browser Lesson session', async () => {
    const documents = documentsAt('baseline/content/lessons/aes-128-comparison-demo/lesson.yaml')
    const previousWorker = globalThis.Worker
    globalThis.Worker = LocalWorker as unknown as typeof Worker
    try {
      const created = createBrowserLessonSession(documents, 'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
      expect(created.ok).toBe(true)
      if (!created.ok) throw new Error(JSON.stringify(created.diagnostics))
      const session = created.value
      try {
        expect((await session.enter()).ok).toBe(true)
        const keyResult = await session.next()
        expect(keyResult.ok).toBe(true)
        if (!keyResult.ok) throw new Error(JSON.stringify(keyResult.diagnostics))
        expect(keyResult.value.stepId).toBe('compare-key')
        expect(keyResult.value.comparisons['compare-key'].checkpoints.find((checkpoint) => checkpoint.path === 'round-key-0.value'))
          .toMatchObject({ complete: true, changedBits: 1 })

        const ciphertextResult = await session.next()
        expect(ciphertextResult.ok).toBe(true)
        if (!ciphertextResult.ok) throw new Error(JSON.stringify(ciphertextResult.diagnostics))
        expect(ciphertextResult.value.stepId).toBe('compare-ciphertext')
        const ciphertextComparison = ciphertextResult.value.comparisons['compare-ciphertext']
        const ciphertextCheckpoint = ciphertextComparison.checkpoints.find((checkpoint) => checkpoint.path === 'ciphertext.value')
        expect(ciphertextCheckpoint).toMatchObject({ complete: true, changedBits: 1 })
        if (!ciphertextCheckpoint?.complete) throw new Error('Expected ciphertext checkpoint.')
        expect(hex(ciphertextCheckpoint.left)).toBe('0x69c4e0d86a7b0430d8cdb78070b4c55a')
        expect(hex(ciphertextCheckpoint.right)).toBe('0xe9c4e0d86a7b0430d8cdb78070b4c55a')
        expect(hex(ciphertextCheckpoint.mask)).toBe('0x80000000000000000000000000000000')
        const recovered = ciphertextComparison.checkpoints.find((checkpoint) => checkpoint.path === 'cipher-0-add-round-key.value')
        expect(recovered).toMatchObject({ complete: true })
        if (!recovered?.complete) throw new Error('Expected recovered plaintext checkpoint.')
        expect(hex(recovered.left)).toBe('0x00112233445566778899aabbccddeeff')

        const decryptKeyResult = await session.next()
        expect(decryptKeyResult.ok).toBe(true)
        if (!decryptKeyResult.ok) throw new Error(JSON.stringify(decryptKeyResult.diagnostics))
        expect(decryptKeyResult.value.stepId).toBe('compare-decrypt-key')
        const decryptKeyComparison = decryptKeyResult.value.comparisons['compare-decrypt-key']
        const decryptCiphertext = decryptKeyComparison.checkpoints.find((checkpoint) => checkpoint.path === 'ciphertext.value')
        expect(decryptCiphertext).toMatchObject({ complete: true, changedBits: 0 })
        if (!decryptCiphertext?.complete) throw new Error('Expected decrypt ciphertext checkpoint.')
        expect(hex(decryptCiphertext.left)).toBe('0x69c4e0d86a7b0430d8cdb78070b4c55a')
        expect(decryptKeyComparison.checkpoints.find((checkpoint) => checkpoint.path === 'round-key-0.value'))
          .toMatchObject({ complete: true, changedBits: 1 })
      } finally {
        session.dispose()
      }
    } finally {
      globalThis.Worker = previousWorker
    }
  })

  it('executes the converted baseline substitution Lesson and retains its matched check', () => {
    const path = 'baseline/content/lessons/classical-substitution/lesson.yaml'
    const documents = documentsAt(path)
    expect(validateLessonDocuments(documents, visualizerCatalog)).toMatchObject({
      ok: true,
      diagnostics: [],
      notices: [],
      dryRun: { steps: [{ id: 'inputs' }, { id: 'execute', check: { kind: 'equal', matched: true } }] },
    })
    const lesson = compiledAt(path)
    expect(lesson.steps[1].check).toMatchObject({ kind: 'equal', feedback: { match: 'match', mismatch: 'mismatch' } })
    const execute = lesson.steps[1].execute!
    const inputs = Object.fromEntries(Object.entries(execute.bindings).map(([port, reference]) => [
      port, referenceValue(lesson, reference),
    ]))
    const response = executeWorkerRequest({
      requestId: 'baseline-substitution',
      kind: 'execute',
      payload: { graph: lesson.graphs[execute.graph].graph, inputs },
    })
    expect(response.kind).toBe('snapshot')
    if (response.kind !== 'snapshot') throw new Error(JSON.stringify(response))
    expect(response.snapshot.outputs['cipher.text']).toMatchObject({ type: { family: 'alphabet-text', mapping: 'latin' }, symbols: [...'QWE BNM!'] })
  })

  it('executes the converted baseline fallback XOR with its default locale', () => {
    const path = 'baseline/content/lessons/fallback-xor/lesson.yaml'
    const documents = documentsAt(path)
    expect(Object.keys(documents.locales)).toEqual(['en-US'])
    expect(validateLessonDocuments(documents, visualizerCatalog)).toMatchObject({
      ok: true,
      diagnostics: [],
      notices: [],
      dryRun: { steps: [{ id: 'introduction' }, { id: 'enter-input' }, { id: 'calculate' }] },
    })
    const lesson = compiledAt(path)
    expect(lesson.defaultLocale).toBe('en-US')
    expect(Object.keys(lesson.locales)).toEqual(['en-US'])
    const session = createBrowserLessonSession(documents, 'zh-CN', i18n.getFixedT('zh-CN', 'translations'), visualizerCatalog)
    expect(session.ok).toBe(true)
    if (!session.ok) return
    try {
      expect(session.value.locale).toBe('en-US')
    } finally {
      session.value.dispose()
    }
    const execute = lesson.steps[2].execute!
    const inputs = Object.fromEntries(Object.entries(execute.bindings).map(([port, reference]) => [
      port, referenceValue(lesson, reference),
    ]))
    const response = executeWorkerRequest({
      requestId: 'baseline-fallback-xor',
      kind: 'execute',
      payload: { graph: lesson.graphs[execute.graph].graph, inputs },
    })
    expect(response.kind).toBe('snapshot')
    if (response.kind !== 'snapshot') throw new Error(JSON.stringify(response))
    expect(hex(response.snapshot.outputs['mixed.value'] as BitsValue)).toBe('0x0ff0')
  })

  it('executes the converted baseline XOR intro equal and choice checks', () => {
    const path = 'baseline/content/lessons/xor-intro/lesson.yaml'
    const documents = documentsAt(path)
    expect(validateLessonDocuments(documents, visualizerCatalog)).toMatchObject({
      ok: true,
      diagnostics: [],
      notices: [],
      dryRun: {
        steps: [
          { id: 'introduction' },
          { id: 'enter-input' },
          { id: 'calculate', check: { kind: 'equal', matched: true } },
          { id: 'identify-operation', check: { kind: 'choice' } },
        ],
      },
    })
    const lesson = compiledAt(path)
    expect(lesson.steps[2].check).toMatchObject({ kind: 'equal' })
    expect(lesson.steps[3].check).toMatchObject({ kind: 'choice', correct: 'xor' })
    const execute = lesson.steps[2].execute!
    const inputs = Object.fromEntries(Object.entries(execute.bindings).map(([port, reference]) => [
      port, referenceValue(lesson, reference),
    ]))
    const response = executeWorkerRequest({
      requestId: 'baseline-xor-intro',
      kind: 'execute',
      payload: { graph: lesson.graphs[execute.graph].graph, inputs },
    })
    expect(response.kind).toBe('snapshot')
    if (response.kind !== 'snapshot') throw new Error(JSON.stringify(response))
    expect(hex(response.snapshot.outputs['mixed.value'] as BitsValue)).toBe('0x0ff0')
  })
})
