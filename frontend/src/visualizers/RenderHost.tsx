import { useTranslation } from 'react-i18next'
import React, { useMemo } from 'react'
import { hex, type CompiledGraph, type AlphabetMapping, type AlphabetPolicyValue, type AlphabetTextValue, type AvalancheComparison, type WorkerExecutionSnapshot } from 'crypto_graph'
import type { LessonPresentation } from '../lesson_runtime'
import { classicalCipherPositions, ClassicalCipherRenderer } from './ClassicalCipher'
import { ExecutionTraceRenderer, type ExecutionTraceRendererProps } from './ExecutionTrace'

export type RenderHostProps = {
  /** Absent for descriptor-free Steps, whose execution renders as a generic trace. */
  readonly invocation?: { readonly id: string, readonly compare?: { readonly kind: 'avalanche' | 'generic', readonly sources?: readonly string[] } }
  /** Explicit presentation metadata; never inferred from key length or graph identity. */
  readonly presentation?: LessonPresentation
  /** Main-thread compilation; never transported in execution snapshots. */
  readonly compiledGraph?: CompiledGraph
  /** Text values for locale-specific presentation label IDs authored by the Lesson. */
  readonly lessonTexts?: Readonly<Record<string, string>>
  readonly overlay?: ExecutionTraceRendererProps['overlay']
  readonly comparison?: AvalancheComparison
  readonly execution?: WorkerExecutionSnapshot
  readonly dimensions: { readonly width: number, readonly height: number }
  readonly reducedMotion: boolean
  readonly executionIdentity: string
  readonly classicalCipher?: {
    readonly input: AlphabetTextValue
    readonly output: AlphabetTextValue
    readonly mapping: AlphabetMapping
    readonly policy: AlphabetPolicyValue
    readonly policyLabel: string
    readonly motionDirection?: 1 | -1
    readonly direct?: boolean
    readonly vigenereKey?: AlphabetTextValue
    readonly affine?: { readonly a: number, readonly b: number }
    readonly caesar?: { readonly shift: number, readonly onCommit?: (shift: number) => void }
  }
}

const safeHex = (value: unknown): string =>
  typeof value === 'object' && value !== null && 'type' in value && 'bytes' in value
    && (value as { bytes: unknown }).bytes instanceof Uint8Array
    ? hex(value as Parameters<typeof hex>[0])
    : '—'

const Fallback: React.FC<Pick<RenderHostProps, 'comparison' | 'execution'>> = ({ comparison, execution }) => {
  const { t } = useTranslation('visualizers', { keyPrefix: 'fallback' })
  const events = execution?.trace.filter((event): event is import('crypto_graph').TraceEvent =>
    'value' in event && event.value !== undefined) ?? []
  if (!comparison) return <section role="alert">
    <h3>{t('title')}</h3>
    <table>
      <caption>{t('executionSummary')}</caption>
      <thead><tr><th>{t('path')}</th><th>{t('value')}</th></tr></thead>
      <tbody>{events.map((event) => <tr key={event.path}><th>{event.path}</th><td>{safeHex(event.value)}</td></tr>)}</tbody>
    </table>
  </section>
  return <section role="alert">
    <h3>{t('title')}</h3>
    <table>
      <caption>{t('comparisonSummary')}</caption>
      <thead><tr><th>{t('path')}</th><th>{t('baseline')}</th><th>{t('changed')}</th><th>{t('mask')}</th></tr></thead>
      <tbody>{comparison.checkpoints.map((checkpoint) => checkpoint.complete
        ? <tr key={checkpoint.path}>
          <th>{checkpoint.path}</th><td>{safeHex(checkpoint.left)}</td><td>{safeHex(checkpoint.right)}</td><td>{safeHex(checkpoint.mask)}</td>
        </tr>
        : <tr key={checkpoint.path}><th>{checkpoint.path}</th><td colSpan={3}>{t('gap')}</td></tr>)}</tbody>
    </table>
  </section>
}

class IsolatedRenderer extends React.Component<Pick<RenderHostProps, 'comparison' | 'execution'> & { readonly children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  render(): React.ReactNode {
    if (this.state.failed) return <Fallback comparison={this.props.comparison} execution={this.props.execution} />
    return this.props.children
  }
}

export const RenderHost: React.FC<RenderHostProps> = (props) => {
  const presentation = useMemo(() => props.presentation?.labels && props.lessonTexts
    ? { ...props.presentation, labels: Object.fromEntries(Object.entries(props.presentation.labels).map(([identity, textId]) => [identity, props.lessonTexts![textId] ?? textId])) }
    : props.presentation, [props.presentation, props.lessonTexts])
  const spn = useMemo(() => presentation?.kind === 'spn-cipher' && props.compiledGraph
    ? { graph: props.compiledGraph, presentation } : undefined, [presentation, props.compiledGraph])
  const overlay = useMemo(() => props.overlay && { ...props.overlay, presentation: props.overlay.presentation && {
    ...props.overlay.presentation,
    ...(props.overlay.presentation.labels && props.lessonTexts ? { labels: Object.fromEntries(Object.entries(props.overlay.presentation.labels).map(([identity, textId]) => [identity, props.lessonTexts![textId] ?? textId])) } : {}),
  } }, [props.overlay?.anchors, props.overlay?.execution, props.overlay?.comparison, props.overlay?.avalancheSources, props.overlay?.graph, props.overlay?.presentation, props.lessonTexts])
  return <IsolatedRenderer comparison={props.comparison} execution={props.execution} key={props.executionIdentity}>
    {props.comparison && props.compiledGraph
      ? <ExecutionTraceRenderer
        execution={props.comparison.executions.baseline}
        comparison={props.comparison}
        avalancheSources={props.invocation?.compare?.kind === 'avalanche' ? props.invocation.compare.sources : undefined}
        graph={props.compiledGraph}
        executionIdentity={props.executionIdentity}
        primitiveLabels={presentation?.labels}
        spn={spn}
        overlay={overlay}
      />
      : presentation?.kind === 'spn-cipher' && props.execution
        ? <ExecutionTraceRenderer
          execution={props.execution}
          executionIdentity={props.executionIdentity}
          primitiveLabels={presentation.labels}
          spn={spn}
          overlay={overlay}
        />
        : !props.invocation && props.execution
          ? <ExecutionTraceRenderer
            execution={props.execution}
            executionIdentity={props.executionIdentity}
            primitiveLabels={presentation?.labels}
          />
          : props.invocation?.id === 'classical-cipher@1' && props.classicalCipher
            ? <ClassicalCipherRenderer
              {...props.classicalCipher}
              positions={classicalCipherPositions(
                props.classicalCipher.input,
                props.classicalCipher.output,
                props.classicalCipher.mapping,
              )}
              reducedMotion={props.reducedMotion}
            />
            : <Fallback comparison={props.comparison} execution={props.execution} />}
  </IsolatedRenderer>
}
