import { I18nextProvider } from 'react-i18next'
import i18n from '../app/i18n'
import { describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import React from 'react'
import {
  aesCipherGraph,
  alphabetPolicy,
  alphabetText,
  bits,
  compile,
  executeWorkerRequest,
  hex,
  integer,
  teachingSpnGraph,
  type WorkerExecutionSnapshot,
} from '../crypto_graph'
import { teachingSpnV2DemoDocuments } from '../../demos/teachingSpnV2Lesson'
import { compileLesson, createBrowserLessonSession } from '../lesson_runtime'
import { executionTracePresentation } from './ExecutionTrace'
import { classicalCipherPositions } from './ClassicalCipher'
import { RenderHost, visualizerCatalog } from './index'

/** Sync Worker stand-in for Browser Lesson session tests; routes to executeWorkerRequest. */
class WorkerStub {
  private listeners: Array<(event: MessageEvent<unknown>) => void> = []

  addEventListener(type: string, listener: (event: MessageEvent<unknown>) => void): void {
    if (type === 'message') this.listeners.push(listener)
  }

  postMessage(request: Parameters<typeof executeWorkerRequest>[0]): void {
    queueMicrotask(() => this.listeners.forEach((listener) => listener({ data: executeWorkerRequest(request) } as MessageEvent<unknown>)))
  }

  terminate(): void {}
}

describe('Shared trace visuals', () => {
  it('renders the fixed SPN comparison through shared v2 visuals', () => {
    const graphFor = (value: readonly [number, number]) => ({
      ...teachingSpnGraph,
      nodes: teachingSpnGraph.nodes.map((node) => node.id === 'state'
        ? { ...node, parameters: { ...node.parameters, value: bits(16, Uint8Array.from(value)) } }
        : node),
    })
    const compiled = compile(teachingSpnGraph)
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics))
    const response = executeWorkerRequest({
      requestId: 'shared-visuals',
      kind: 'compare',
      payload: { left: { graph: graphFor([0x12, 0x34]) }, right: { graph: graphFor([0x12, 0x35]) } },
    })
    expect(response.kind).toBe('comparison')
    if (response.kind !== 'comparison') return
    const hosted = render(React.createElement(I18nextProvider, { i18n: i18n.cloneInstance({ lng: 'en-US' }) }, React.createElement(RenderHost, {
      comparison: response.comparison,
      compiledGraph: compiled.value,
      dimensions: { width: 1100, height: 700 },
      executionIdentity: 'shared-visuals-host',
      invocation: { id: 'avalanche@1', compare: { kind: 'avalanche', sources: ['state'] } },
      reducedMotion: true,
    })))
    expect(hosted.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Execution comparison' })).toBeVisible()
  })
})

describe('Visualizer Catalog (#32)', () => {
  it('publishes current descriptors and omits retired teaching-spn@1', () => {
    expect(visualizerCatalog.get('avalanche@1')).toMatchObject({
      id: 'avalanche',
      major: 1,
      trace: { family: 'comparison', level: 'detail' },
      limits: { bits: 16 },
      dimensions: { minWidth: 900, minHeight: 500 },
      accessibility: { summary: 'avalanche.summary' },
    })
    expect(visualizerCatalog.get('avalanche@1')?.slots).toEqual({
      comparison: { family: 'avalanche-comparison' },
    })
    expect(visualizerCatalog.get('avalanche@2')).toBeUndefined()
    expect(visualizerCatalog.get('classical-cipher@1')).toMatchObject({
      id: 'classical-cipher',
      major: 1,
      trace: { family: 'execution', level: 'detail' },
    })
    expect(visualizerCatalog.get('teaching-spn@1')).toBeUndefined()
  })

  it('compiles and runs the v2 Teaching SPN fixture through the Catalog', async () => {
    const result = compileLesson(teachingSpnV2DemoDocuments, visualizerCatalog)
    expect(result).toMatchObject({
      ok: true,
      value: {
        steps: [{
          id: 'execute',
          presentation: {
            kind: 'spn-cipher',
            labels: {
              'core.substitute-nibbles@1': 'substitute-label',
              'spn.permute-gather@1': 'permute-label',
            },
          },
        }],
      },
    })
    if (!result.ok) return
    const previousWorker = globalThis.Worker
    globalThis.Worker = WorkerStub as unknown as typeof Worker
    try {
      const session = createBrowserLessonSession(teachingSpnV2DemoDocuments, 'en-US', i18n.getFixedT('en-US', 'translations'), visualizerCatalog)
      expect(session.ok).toBe(true)
      if (!session.ok) return
      const entered = await session.value.enter()
      expect(entered.ok && hex(entered.value.snapshots.execute.outputs['result.value'] as never)).toBe('0x674b')
      session.value.dispose()
    } finally {
      globalThis.Worker = previousWorker
    }
  })

  it('validates one plaintext-change comparison through the Catalog', () => {
    const documents = {
      lesson: `version: 2
id: avalanche
default_locale: en-US
inputs:
  plaintext: {type: {family: bits, size: 16}, encoding: hex, default: "0x0f0f"}
  changed_plaintext: {type: {family: bits, size: 16}, encoding: hex, default: "0x00ff"}
constants:
  key: {type: {family: bits, size: 16}, encoding: hex, value: "0x0f0f"}
graphs:
  network:
    nodes:
      - {id: plaintext, operation: core.source@1, parameters: {type: {family: bits, size: 16}}}
      - {id: key, operation: core.source@1, parameters: {type: {family: bits, size: 16}}}
      - {id: output, operation: core.xor@1, inputs: {left: {node: plaintext, port: value}, right: {node: key, port: value}}}
    outputs: [{node: output, port: value}]
steps:
  - id: compare
    visualizer:
      id: avalanche@1
      compare:
        kind: avalanche
        sources: [plaintext]
        graph: network
        bindings:
          plaintext:
            baseline: {input: plaintext}
            changed: {input: changed_plaintext}
          key: {constant: key}
        traceLevel: detail
`,
      locales: { 'en-US': 'title: Avalanche\nsummary: Compare two executions.\ntexts: {}' },
    }
    const result = compileLesson(documents, visualizerCatalog)

    expect(result).toMatchObject({
      ok: true,
      value: {
        steps: [{
          visualizer: {
            id: 'avalanche@1',
            compare: {
              kind: 'avalanche',
              graph: 'network',
              sources: ['plaintext'],
              traceLevel: 'detail',
            },
          },
        }],
      },
    })

    for (const lesson of [
      documents.lesson.replace('changed: {input: changed_plaintext}', 'changed: {input: missing}'),
      documents.lesson.replace('key: {constant: key}', 'key: {constant: missing}'),
      documents.lesson.replace('        sources: [plaintext]\n', ''),
      documents.lesson.replace(/      compare:[\s\S]*?        traceLevel: detail\n/, ''),
    ]) expect(compileLesson({ ...documents, lesson }, visualizerCatalog).ok).toBe(false)
  })

  it('maps classical cipher positions and disables movement in reduced-motion mode', () => {
    const mapping = { id: 'latin', symbols: [...'ABC'] }
    const input = alphabetText(mapping, 'Ab')
    const output = alphabetText(mapping, 'Cb')
    expect(classicalCipherPositions(input, output, mapping)).toEqual([
      { input: 'A', output: 'C', sourcePosition: 0, targetPosition: 2, mapped: true },
      { input: 'b', output: 'b', mapped: false },
    ])
    const rendered = render(React.createElement(I18nextProvider, { i18n: i18n.cloneInstance({ lng: 'en-US' }) }, React.createElement(RenderHost, {
      invocation: { id: 'classical-cipher@1' },
      dimensions: { width: 600, height: 240 },
      executionIdentity: 'classical-cipher',
      reducedMotion: true,
      classicalCipher: { input, output, mapping, policy: alphabetPolicy('preserve'), policyLabel: 'Preserve unmapped characters' },
    })))
    expect(rendered.getByLabelText('Classical cipher position mapping')).toBeVisible()
    expect(rendered.getByText('Unmapped')).toBeVisible()
  })
})

describe('Descriptor-free generic traces (ADR 0006)', () => {
  it('returns a generic incomplete-trace diagnostic and gap row for a truncated descriptor-free trace', () => {
    const zeroRoundKeys = Object.fromEntries(Array.from({ length: 11 }, (_, round) => [`round-key-${round}.value`, bits(128, new Uint8Array(16))]))
    const response = executeWorkerRequest({
      requestId: 'generic-cipher-truncated',
      kind: 'execute',
      payload: {
        graph: aesCipherGraph(),
        inputs: { 'plaintext.value': bits(128, new Uint8Array(16)), ...zeroRoundKeys },
        limits: { traceEvents: 3 },
      },
    })
    expect(response.kind).toBe('snapshot')
    if (response.kind !== 'snapshot') return
    expect(executionTracePresentation(response.snapshot, i18n.getFixedT('en-US', 'visualizers'), 'generic').diagnostics).toEqual([{
      code: 'trace.incomplete',
      message: expect.any(String),
      path: 'trace',
      details: { retained: 3, dropped: response.snapshot.traceStatus.dropped },
    }])
    render(React.createElement(I18nextProvider, { i18n: i18n.cloneInstance({ lng: 'zh-CN' }) }, React.createElement(RenderHost, {
      dimensions: { width: 320, height: 200 },
      execution: response.snapshot,
      executionIdentity: 'generic-cipher-truncated',
      reducedMotion: true,
    })))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByRole('row', { name: /^输入 — 0x0{32}$/ })).toHaveLength(2)
    expect(screen.getByRole('row', { name: /^异或 — 0x0{32}$/ })).toBeVisible()
    expect(screen.getAllByText('轨迹缺口').length).toBeGreaterThan(0)
    expect(screen.queryByRole('row', { name: /输出/ })).toBeNull()
  })

  it('renders an ordinary v2 SPN trace as semantic rows with no lineage controls', () => {
    const response = executeWorkerRequest({ requestId: 'generic-spn', kind: 'execute', payload: { graph: teachingSpnGraph } })
    expect(response.kind).toBe('snapshot')
    if (response.kind !== 'snapshot') return
    render(React.createElement(I18nextProvider, { i18n: i18n.cloneInstance({ lng: 'en-US' }) }, React.createElement(RenderHost, {
      dimensions: { width: 900, height: 500 },
      execution: response.snapshot,
      executionIdentity: 'generic-spn',
      reducedMotion: true,
    })))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('columnheader', { name: 'Stage' })).toBeVisible()
    expect(screen.getByRole('row', { name: /^XOR 1 1 0x/ })).toBeVisible()
    expect(screen.getByRole('row', { name: /^SPN substitution 1 1 0x/ })).toBeVisible()
    expect(screen.getByRole('row', { name: /^SPN scatter permutation 1 1 0x/ })).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('renders an ordinary classical trace with retained output text and no registered descriptor', () => {
    const response = executeWorkerRequest({
      requestId: 'generic-caesar',
      kind: 'execute',
      payload: {
        graph: {
          schema: 2,
          alphabetMappings: [{ id: 'latin', symbols: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'] }],
          nodes: [
            { id: 'text', operation: 'core.source@1', parameters: { type: { family: 'alphabet-text', mapping: 'latin' } } },
            { id: 'shift', operation: 'core.source@1', parameters: { type: { family: 'integer', signed: true, safe: true } } },
            { id: 'policy', operation: 'core.source@1', parameters: { type: { family: 'alphabet-policy' } } },
            { id: 'cipher', operation: 'classical.caesar@1', inputs: { text: { node: 'text', port: 'value' }, shift: { node: 'shift', port: 'value' }, policy: { node: 'policy', port: 'value' } } },
          ],
          outputs: [{ node: 'cipher', port: 'text' }],
        },
        inputs: {
          'text.value': alphabetText({ id: 'latin', symbols: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'] }, 'ABC'),
          'shift.value': integer(3),
          'policy.value': alphabetPolicy('preserve'),
        },
      },
    })
    expect(response.kind).toBe('snapshot')
    if (response.kind !== 'snapshot') return
    render(React.createElement(I18nextProvider, { i18n: i18n.cloneInstance({ lng: 'zh-CN' }) }, React.createElement(RenderHost, {
      dimensions: { width: 320, height: 200 },
      execution: response.snapshot,
      executionIdentity: 'generic-caesar',
      reducedMotion: true,
    })))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('heading', { name: '执行轨迹' })).toBeVisible()
    expect(screen.getByRole('row', { name: /^凯撒密码 — DEF$/ })).toBeVisible()
    expect(screen.getAllByRole('row', { name: /^输入 — / })).toHaveLength(3)
  })

  it('renders an ordinary XOR trace with the actual left/right fixture', () => {
    const response = executeWorkerRequest({
      requestId: 'generic-xor',
      kind: 'execute',
      payload: {
        graph: {
          schema: 2,
          nodes: [
            { id: 'input', operation: 'core.source@1', parameters: { type: { family: 'bits', size: 8 } } },
            { id: 'key', operation: 'core.source@1', parameters: { type: { family: 'bits', size: 8 } } },
            { id: 'xor', operation: 'core.xor@1', inputs: { left: { node: 'input', port: 'value' }, right: { node: 'key', port: 'value' } } },
          ],
          outputs: [{ node: 'xor', port: 'value' }],
        },
        inputs: {
          'input.value': { type: { family: 'bits', size: 8 }, bytes: new Uint8Array([0b10101010]) },
          'key.value': { type: { family: 'bits', size: 8 }, bytes: new Uint8Array([0b11110000]) },
        },
      },
    })
    expect(response.kind).toBe('snapshot')
    if (response.kind !== 'snapshot') return
    render(React.createElement(I18nextProvider, { i18n: i18n.cloneInstance({ lng: 'zh-CN' }) }, React.createElement(RenderHost, {
      dimensions: { width: 320, height: 200 },
      execution: response.snapshot,
      executionIdentity: 'generic-xor',
      reducedMotion: true,
    })))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('row', { name: /^异或 — 0x5a$/ })).toBeVisible()
  })

  it('renders v2 default trace events in both supported locales', () => {
    const state = bits(8, new Uint8Array([0x12]))
    const output = bits(8, new Uint8Array([0xff]))
    const snapshot: WorkerExecutionSnapshot = {
      outputs: { 'mixed.value': output },
      trace: [
        { path: 'state.value', level: 'detail', primitive: 'core.source@1', parameters: {}, role: 'state', round: 0, unit: 8, value: state },
        { path: 'mixed.value', level: 'detail', primitive: 'core.xor@1', parameters: {}, role: 'state', round: 0, unit: 8, value: output },
      ],
      traceStatus: { truncated: false, retained: 2, dropped: 0 },
    }
    expect(executionTracePresentation(snapshot, i18n.getFixedT('en-US', 'visualizers'), 'v2-en').sections[0].rows.map((row) => row.label)).toEqual([
      'Source 0', 'XOR 0',
    ])
    expect(executionTracePresentation(snapshot, i18n.getFixedT('zh-CN', 'visualizers'), 'v2-zh').sections[0].rows.map((row) => row.label)).toEqual([
      '输入 0', '异或 0',
    ])
    expect(executionTracePresentation(snapshot, i18n.getFixedT('en-US', 'visualizers'), 'v2-en', { 'core.xor@1': 'Custom XOR' }).sections[0].rows.map((row) => row.label)).toEqual([
      'Source 0', 'Custom XOR 0',
    ])
  })

  it('resolves v2 presentation label IDs through the active Lesson locale', () => {
    const response = executeWorkerRequest({ requestId: 'v2-labels', kind: 'execute', payload: { graph: {
      schema: 2,
      nodes: [
        { id: 'source', operation: 'core.source@1', parameters: { type: { family: 'bits', size: 4 }, value: bits(4, Uint8Array.of(0x1)) } },
        { id: 'substitute', operation: 'core.substitute-nibbles@1', inputs: { value: { node: 'source', port: 'value' } }, parameters: { sBox: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] } },
      ],
      outputs: [{ node: 'substitute', port: 'value' }],
    } } })
    expect(response.kind).toBe('snapshot')
    if (response.kind !== 'snapshot') return
    const presentation = { kind: 'spn-cipher' as const, labels: { 'core.substitute-nibbles@1': 'substitute-label' } }
    const props = { dimensions: { width: 320, height: 200 }, execution: response.snapshot, executionIdentity: 'v2-labels', reducedMotion: true, presentation, lessonTexts: { 'substitute-label': 'Nibble substitution' } }
    const english = render(React.createElement(RenderHost, props))
    expect(english.getByRole('row', { name: /Nibble substitution/ })).toBeVisible()
    english.rerender(React.createElement(I18nextProvider, { i18n: i18n.cloneInstance({ lng: 'zh-CN' }) }, React.createElement(RenderHost, { ...props, lessonTexts: { 'substitute-label': '半字节替换' } })))
    expect(screen.getByRole('row', { name: /半字节替换/ })).toBeVisible()
    cleanup()
  })
})
