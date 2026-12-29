import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'
import { classicalV2Documents } from '../../demos/classicalV2Lessons'
import { expect, it } from 'vitest'
import { executeWorkerRequest, hex, type BitsValue } from '../crypto_graph'
import { visualizerCatalog } from '../visualizers'
import { compileLesson, validateLessonDocuments } from './index'

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../docs/examples/migration')
const example = (path: string): string => readFileSync(join(root, path), 'utf8')

it('executes the complete documented v2 XOR Lesson with both locales (#114)', () => {
  const documents = {
    lesson: example('xor-v2/lesson.yaml'),
    locales: { 'en-US': example('xor-v2/locales/en-US.yaml'), 'zh-CN': example('xor-v2/locales/zh-CN.yaml') },
  }
  const compiled = compileLesson(documents, visualizerCatalog)
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics))
  expect(compiled.value.notices).toEqual([])
  expect(Object.keys(compiled.value.locales)).toEqual(['en-US', 'zh-CN'])
  expect(validateLessonDocuments(documents, visualizerCatalog)).toMatchObject({ ok: true, diagnostics: [], notices: [] })
  const response = executeWorkerRequest({ requestId: 'guide-v2', kind: 'execute', payload: {
    graph: compiled.value.graphs.mix.graph,
    inputs: { 'state.value': compiled.value.inputs.plaintext.default, 'mask.value': compiled.value.constants.mask },
  } })
  if (response.kind !== 'snapshot') throw new Error(JSON.stringify(response))
  expect(hex(response.snapshot.outputs['result.value'] as BitsValue)).toBe('0x12cb')
  expect(response.snapshot.trace.map((event) => ({ path: event.path, value: 'value' in event ? hex(event.value as BitsValue) : undefined }))).toEqual([
    { path: 'state.value', value: '0x1234' },
    { path: 'mask.value', value: '0x00ff' },
    { path: 'mixed.value', value: '0x12cb' },
    { path: 'result.value', value: '0x12cb' },
  ])
  expect(compiled.value.steps[0].presentation).toMatchObject({ kind: 'spn-cipher', labels: { 'core.xor@1': 'mix-label' } })
  expect(compiled.value.locales['en-US'].texts['mix-label']).toBe('Mix with the mask')
  expect(compiled.value.locales['zh-CN'].texts['mix-label']).toBe('与掩码异或')
})

it('rejects the documented v1 XOR root with retirement guidance and no dry run', () => {
  const documents = {
    lesson: example('xor-v1/lesson.yaml'),
    locales: { 'en-US': example('xor-v1/locales/en-US.yaml'), 'zh-CN': example('xor-v1/locales/zh-CN.yaml') },
  }
  const validation = validateLessonDocuments(documents, visualizerCatalog)
  expect(validation).toMatchObject({
    ok: false,
    notices: [],
    diagnostics: [expect.objectContaining({
      code: 'lesson.unsupported-version',
      path: 'version',
      span: { file: 'lesson.yaml', line: 1, column: 10 },
      details: { version: 1 },
    })],
  })
  expect(validation.diagnostics[0].message).toMatch(/retired/i)
  expect(validation.diagnostics[0].message).toContain('docs/MIGRATION-v2.md')
  expect(validation.dryRun).toBeUndefined()
  expect(compileLesson(documents, visualizerCatalog)).toMatchObject({
    ok: false,
    diagnostics: [expect.objectContaining({ code: 'lesson.unsupported-version', path: 'version' })],
  })
})

it('treats explicit v2 and omitted version identically for the documented XOR Lesson', () => {
  const explicit = {
    lesson: example('xor-v2/lesson.yaml'),
    locales: { 'en-US': example('xor-v2/locales/en-US.yaml'), 'zh-CN': example('xor-v2/locales/zh-CN.yaml') },
  }
  const omitted = { ...explicit, lesson: explicit.lesson.replace('version: 2\n', '') }
  const explicitCompiled = compileLesson(explicit, visualizerCatalog)
  const omittedCompiled = compileLesson(omitted, visualizerCatalog)
  if (!explicitCompiled.ok || !omittedCompiled.ok) throw new Error('Expected both equivalent Lessons to compile.')
  const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, item) => key === 'origin' ? undefined : item))
  expect(normalize(omittedCompiled.value)).toEqual(normalize(explicitCompiled.value))
  expect(validateLessonDocuments(omitted, visualizerCatalog)).toEqual(validateLessonDocuments(explicit, visualizerCatalog))
})

it('preserves the documented five-bit concat value across Steps (#114)', () => {
  const documents = {
    lesson: example('projection/lesson.yaml'),
    locales: { 'en-US': example('projection/locales/en-US.yaml'), 'zh-CN': example('projection/locales/zh-CN.yaml') },
  }
  const compiled = compileLesson(documents, visualizerCatalog)
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics))
  expect(validateLessonDocuments(documents, visualizerCatalog)).toMatchObject({
    ok: true, notices: [], dryRun: { steps: [{ id: 'compose' }, { id: 'consume' }] },
  })
  const composed = executeWorkerRequest({ requestId: 'guide-compose', kind: 'execute', payload: {
    graph: compiled.value.graphs.compose.graph,
    inputs: { 'left.value': compiled.value.inputs.left.default, 'right.value': compiled.value.inputs.right.default },
  } })
  if (composed.kind !== 'snapshot') throw new Error(JSON.stringify(composed))
  const value = composed.snapshot.outputs['joined.value'] as BitsValue
  expect(value.type).toEqual({ family: 'bits', size: 5 })
  expect(hex(value)).toBe('0x0a')
  expect([...value.bytes]).toEqual([0x0a])
  const consumed = executeWorkerRequest({ requestId: 'guide-consume', kind: 'execute', payload: {
    graph: compiled.value.graphs.consume.graph, inputs: { 'value.value': value },
  } })
  if (consumed.kind !== 'snapshot') throw new Error(JSON.stringify(consumed))
  expect(consumed.snapshot.outputs['value.value']).toEqual(value)
  expect(consumed.snapshot.trace).toMatchObject([{ path: 'value.value', value }])
})

it('validates the documented same-Step declaration through the public Lesson validator', () => {
  const guide = example('../../MIGRATION-v2.md')
  const snippet = guide.match(/```yaml\n(- id: encrypt\n[\s\S]*?)\n```/)?.[1]
  if (!snippet) throw new Error('The documented Caesar Step is missing.')
  const documents = classicalV2Documents('caesar', true)
  const lesson = parse(documents.lesson)
  const [documented] = parse(snippet)
  expect(documented).toEqual(lesson.steps[0])
  lesson.steps = [documented]
  expect(validateLessonDocuments({ ...documents, lesson: stringify(lesson, { aliasDuplicateObjects: false }) }, visualizerCatalog))
    .toMatchObject({ ok: true, diagnostics: [], dryRun: { steps: [{ id: 'encrypt' }] } })
})
