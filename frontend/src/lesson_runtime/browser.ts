import type { TFunction } from 'i18next'
import { deriveBitFlip, prepareLessonComparison } from './execution'
import {
  CryptoGraphWorkerClient,
  alphabetMapping,
  validateClassicalOperands,
  type AlphabetMapping,
  type AuthoredGraph,
  type AvalancheComparison,
  type CryptoValue,
  type Diagnostic,
  type WorkerExecutionSnapshot,
} from '../crypto_graph'
import { compileLesson, decodeLessonValue, equalCryptoValues, type CompiledLesson, type CompiledStep, type LessonDocuments, type LessonValueReference, type Result, type VisualizerCatalog } from './compiler'

export type LessonCheckResult =
  | { readonly kind: 'equal', readonly matched: boolean, readonly feedback: string }
  | { readonly kind: 'choice', readonly selected: string, readonly correct: boolean, readonly feedback: string }

type ClassicalResult = {
  readonly graph: AuthoredGraph
  readonly inputs: Readonly<Record<string, CryptoValue>>
  readonly snapshot: WorkerExecutionSnapshot
  readonly identity: string
}

export type LessonSessionState = {
  readonly locale: string
  readonly stepIndex: number
  readonly stepId: string
  readonly bitFlips: Readonly<Record<string, { readonly input: string, readonly bit: number }>>
  readonly inputs: Readonly<Record<string, CryptoValue | string>>
  readonly inputDrafts: Readonly<Record<string, string>>
  readonly alphabetDrafts: Readonly<Record<string, string>>
  readonly alphabetDiagnostics: Readonly<Record<string, Diagnostic>>
  readonly inputDiagnostics: Readonly<Record<string, Diagnostic>>
  readonly classicalResults: Readonly<Record<string, ClassicalResult>>
  readonly snapshots: Readonly<Record<string, WorkerExecutionSnapshot>>
  readonly comparisons: Readonly<Record<string, AvalancheComparison>>
  readonly executionIdentities: Readonly<Record<string, string>>
  readonly checkResults: Readonly<Record<string, LessonCheckResult>>
  readonly acceptedDiagnostics: Readonly<Record<string, Diagnostic>>
  readonly executionDiagnostics: Readonly<Record<string, Diagnostic>>
}

type StepExecutionResult = Result<LessonSessionState> & { readonly preflightBlocked?: true }

const diagnostic = (code: string, message: string, path: string): Diagnostic => ({ code, message, path, details: {} })

export const lessonDiagnosticCodes: ReadonlySet<string> = new Set([
  'lesson.execution-cancelled',
  'lesson.invalid-input',
  'lesson.invalid-avalanche',
  'lesson.invalid-step-reference',
  'lesson.comparison-input-unavailable',
  'lesson.missing-step-result',
  'lesson.missing-text',
  'operation-failed',
  'lesson.unknown-field',
  'lesson.unsupported-version',
  'lesson.visualizer-unavailable',
  'lesson.yaml-restriction',
  'lesson.yaml-syntax',
  'cipher.invalid-key',
  'cipher.invalid-transposition-rows',
  'cipher.invalid-affine-key',
  'cipher.invalid-substitution-key',
  'cipher.invalid-vigenere-key',
  'cipher.unmapped-symbol',
  'lesson.v2-feature-in-v1',
  'lesson.v1-feature-in-v2',
  'lesson.v2-unsupported',
  'lesson.invalid-overlay-kind',
  'lesson.overlay-without-schedule-binding',
  'overlay.not-round-key',
  'overlay.schedule-order-inconsistent',
  'overlay.duplicate-anchor',
  'overlay.unbound-round-key',
  'overlay.multiple-schedule-steps',
  'overlay.width-mismatch',
  'presentation.spn-role-required',
  'presentation.spn-round-required',
  'presentation.spn-order-unsupported',
  'presentation.spn-lineage-required',
  'lesson.unknown-constant',
  'lesson.invalid-constant-use',
  'lesson.unsafe-markdown',
  'table.entry-bits-out-of-range',
  'table.entry-out-of-range',
  'table.length-mismatch',
  'aes.invalid-key-word-index',
  'aes.key-word-out-of-range',
  'aes.invalid-rcon-round',
  'cipher.invalid-mapping',
  'cipher.transposition-short-input',
  'comparison.incompatible-structure',
  'comparison.incompatible-trace-level',
  'comparison.incompatible-value',
  'comparison.v2-unsupported',
  'execution.input-limit',
  'execution.invalid-input',
  'execution.invalid-limit',
  'execution.invalid-request',
  'execution.limit-exceeds-global',
  'execution.node-limit',
  'execution.timeout',
  'execution.worker-error',
  'graph.dynamic-loop',
  'graph.invalid-lineage',
  'graph.projection-empty-range',
  'graph.projection-invalid-format',
  'graph.projection-out-of-bounds',
  'graph.single-output-required',
  'graph.structural-mismatch',
  'graph.unbounded-repetition',
  'graph.unresolved-type',
  'operation.invalid-byte-width',
  'operation.invalid-nibble-width',
  'operation.invalid-permutation',
  'operation.invalid-s-box',
  'operation.rotate-word-out-of-bounds',
  'operation.substitute-bytes-range-out-of-bounds',
  'operation.substitute-nibbles-range-out-of-bounds',
  'operation.xor-constant-out-of-bounds',
  'operation.xor-words-out-of-bounds',
  'spn.invalid-permutation',
  'spn.invalid-round-count',
  'spn.invalid-s-box',
  'trace.unsupported-level',
  'duplicate-alphabet-mapping',
  'duplicate-alphabet-symbol',
  'duplicate-node-id',
  'graph-cycle',
  'incompatible-port-type',
  'invalid-alphabet-mapping',
  'invalid-alphabet-symbol',
  'invalid-execution-input',
  'invalid-parameter',
  'invalid-value',
  'missing-execution-input',
  'missing-input',
  'unknown-alphabet-symbol',
  'unknown-input-port',
  'unknown-operation',
  'unknown-output-port',
])

const cloneValue = (value: CryptoValue): CryptoValue => {
  if ('symbol' in value) return { type: { family: 'alphabet-symbol', mapping: value.type.mapping }, symbol: value.symbol }
  if (value.type.family === 'alphabet-text') {
    const text = value as { type: { mapping: string }, symbols: readonly string[] }
    return { type: { family: 'alphabet-text', mapping: text.type.mapping }, symbols: [...text.symbols] }
  }
  if (value.type.family === 'text') return { type: { family: 'text' }, symbols: [...(value as Extract<CryptoValue, { type: { family: 'text' } }>).symbols] }
  if (value.type.family === 'integer') return { type: { family: 'integer', signed: true, safe: true }, value: (value as { value: number }).value }
  if (value.type.family === 'alphabet-policy') return { type: { family: 'alphabet-policy' }, value: (value as { value: 'preserve' | 'strict' }).value }
  if (value.type.family === 'alphabet-direction') return { type: { family: 'alphabet-direction' }, value: (value as { value: 'encrypt' | 'decrypt' }).value }
  if ('words' in value) return { type: { family: 'words', size: value.type.size, wordSize: 8 }, words: value.words.slice() }
  const bytes = value as { type: { family: 'bits' | 'bytes', size: number }, bytes: Uint8Array }
  return bytes.type.family === 'bits'
    ? { type: { family: 'bits', size: bytes.type.size }, bytes: bytes.bytes.slice() }
    : { type: { family: 'bytes', size: bytes.type.size }, bytes: bytes.bytes.slice() }
}

const ownRecord = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> =>
  Object.setPrototypeOf(Object.fromEntries(entries), null)

export class BrowserLessonSession {
  private readonly inputs: Record<string, CryptoValue | string>
  private readonly inputDrafts = new Map<string, string>()
  private readonly operandDiagnostics = new Map<string, { input?: string, diagnostic: Diagnostic, execution?: true }>()
  private readonly alphabetDrafts = new Map<string, string>()
  private readonly alphabetDiagnostics = new Map<string, Diagnostic>()
  private readonly editedAlphabets = new Map<string, AlphabetMapping>()
  private readonly inputDiagnostics: Record<string, Diagnostic> = ownRecord([])
  private readonly classicalResults = new Map<string, ClassicalResult>()
  private readonly invalidatedByClassicalEdit = new Set<string>()
  private readonly snapshots = new Map<string, WorkerExecutionSnapshot>()
  private readonly comparisons = new Map<string, AvalancheComparison>()
  private readonly executionIdentities = new Map<string, string>()
  private readonly checkResults = new Map<string, LessonCheckResult>()
  private readonly acceptedDiagnostics = new Map<string, Diagnostic>()
  private readonly executionDiagnostics = new Map<string, Diagnostic>()
  private readonly worker = new CryptoGraphWorkerClient()
  private readonly bitFlips: Record<string, { input: string, bit: number }> = ownRecord([])
  private readonly invalidBitFlipInputs = new Set<string>()
  private index = 0
  private request = 0
  private generation = 0
  private graphGeneration = 0
  private pendingClassicalExecution?: {
    readonly generation: number
    readonly result: Promise<Result<LessonSessionState>>
  }

  constructor(
    public lesson: CompiledLesson,
    public locale: string,
    private t: TFunction<'translations'>,
  ) {
    this.inputs = ownRecord(Object.entries(lesson.inputs).map(([id, input]) => [id, cloneValue(input.default)]))
    for (const step of lesson.steps) if (step.bitFlip?.length) {
      this.bitFlips[step.id] = { input: step.bitFlip[0].input, bit: 0 }
    }
    this.refreshBitFlips()
  }

  state(): LessonSessionState {
    const step = this.lesson.steps[this.index]
    const operand = this.operandDiagnostics.get(step.id)
    const preflight = operand?.execution ? [[step.id, operand.diagnostic] as const] : []
    const acceptedPreflight = operand?.execution && step.acceptedErrorCodes?.includes(operand.diagnostic.code)
    return {
      locale: this.locale,
      stepIndex: this.index,
      stepId: step.id,
      bitFlips: ownRecord(Object.entries(this.bitFlips).map(([id, value]) => [id, { ...value }])),
      inputs: ownRecord(Object.entries(this.inputs).map(([id, value]) => [id, typeof value === 'string' ? value : cloneValue(value)])),
      inputDrafts: ownRecord(this.inputDrafts),
      alphabetDrafts: ownRecord(this.alphabetDrafts),
      alphabetDiagnostics: ownRecord(operand && !operand.input && !operand.execution ? [...this.alphabetDiagnostics, [step.id, operand.diagnostic]] : this.alphabetDiagnostics),
      inputDiagnostics: ownRecord(Object.entries({ ...this.inputDiagnostics, ...(operand?.input ? { [operand.input]: operand.diagnostic } : {}) })),
      classicalResults: ownRecord(this.classicalResults),
      snapshots: ownRecord(this.snapshots),
      comparisons: ownRecord(this.comparisons),
      executionIdentities: ownRecord(this.executionIdentities),
      checkResults: ownRecord(this.checkResults),
      acceptedDiagnostics: ownRecord(acceptedPreflight ? [...this.acceptedDiagnostics, ...preflight] : this.acceptedDiagnostics),
      executionDiagnostics: ownRecord(acceptedPreflight ? this.executionDiagnostics : [...this.executionDiagnostics, ...preflight]),
    }
  }

  updateDocuments(documents: LessonDocuments, requestedLocale: string, t: TFunction<'translations'>, catalog?: VisualizerCatalog): Result<void> {
    this.t = t
    const compiled = compileLesson(documents, catalog)
    if (!compiled.ok) return compiled
    if (compiled.value.id !== this.lesson.id) {
      return { ok: false, diagnostics: [diagnostic('lesson.invalid-input', this.t('learning.runtime.lessonMismatch', { lng: 'en-US' }), 'id')] }
    }
    const stepId = this.lesson.steps[this.index]?.id
    this.lesson = compiled.value
    this.locale = compiled.value.locales[requestedLocale] ? requestedLocale : compiled.value.defaultLocale
    this.index = Math.max(0, this.lesson.steps.findIndex((step) => step.id === stepId))
    this.graphGeneration += 1
    this.generation += 1
    this.worker.cancel()
    return { ok: true, value: undefined }
  }

  setInput(id: string, value: CryptoValue | string): Result<void> {
    const input = this.lesson.inputs[id]
    if (input && this.lesson.steps.some((step) => step.classicalEdit && step.inputs?.some((editor) => editor.input === id))) {
      if (typeof value === 'string') this.inputDrafts.set(id, value)
      else this.inputDrafts.delete(id)
    }
    const step = this.lesson.steps[this.index]
    const rows = step.classicalEdit?.node.inputs?.rows
    const rowBinding = rows && step.execute?.bindings[`${rows.node}.${rows.port}`]
    const isRows = rowBinding && 'input' in rowBinding ? rowBinding.input === id : this.lesson.id === 'transposition' && id === 'rows'
    const decoded = input && (typeof value === 'string'
      ? decodeLessonValue(input.type, input.encoding, value)
      : JSON.stringify(input.type) === JSON.stringify(value.type)
        ? { ok: true as const, value: cloneValue(value) }
        : { ok: false as const, diagnostics: [diagnostic('lesson.invalid-input', this.t('learning.runtime.inputType', { lng: 'en-US' }), `inputs.${id}`)] })
    if (!decoded || !decoded.ok) {
      this.generation += 1
      this.worker.cancel()
      if (input) this.inputs[id] = value
      if (input) this.invalidateSnapshots(id)
      this.refreshBitFlips()
      const diagnostics = (decoded?.diagnostics ?? [diagnostic('lesson.invalid-input', this.t('learning.runtime.inputType', { lng: 'en-US' }), `inputs.${id}`)])
        .map((item) => isRows && item.code === 'cipher.invalid-key'
          ? { ...item, code: 'cipher.invalid-transposition-rows', message: this.t('learning.runtime.cipher.invalid-transposition-rows', { lng: 'en-US' }), path: `inputs.${id}`, details: { ...item.details, minimum: 2, maximum: 12 } }
          : item)
      if (input) this.inputDiagnostics[id] = diagnostics[0]
      return { ok: false, diagnostics }
    }
    this.generation += 1
    this.worker.cancel()
    this.inputs[id] = decoded.value
    delete this.inputDiagnostics[id]
    this.invalidateSnapshots(id)
    this.refreshBitFlips()
    return { ok: true, value: undefined }
  }

  setAlphabet(draft: string): Result<void> {
    const step = this.lesson.steps[this.index]
    const alphabet = step.classicalEdit?.alphabet
    if (!alphabet) return { ok: false, diagnostics: [diagnostic('lesson.invalid-input',
      this.t('learning.runtime.inputType', { lng: 'en-US' }), `steps.${step.id}.edit_alphabet`)] }
    this.generation += 1
    this.worker.cancel()
    this.alphabetDrafts.set(step.id, draft)
    this.invalidateSnapshots(undefined, step.id)
    const result = alphabetMapping(alphabet.mapping, [...draft])
    if (!result.ok) {
      this.alphabetDiagnostics.set(step.id, result.diagnostics[0])
      this.editedAlphabets.delete(step.id)
      return result
    }
    this.alphabetDiagnostics.delete(step.id)
    this.editedAlphabets.set(step.id, result.value)
    return { ok: true, value: undefined }
  }

  setBitFlip(stepId: string, input: string, bit: number): Result<void> {
    const step = this.lesson.steps.find((step) => step.id === stepId)
    const option = step?.bitFlip?.find((item) => item.input === input)
    const type = this.lesson.inputs[input]?.type
    if (!option || type?.family !== 'bits' || typeof type.size !== 'number' || !Number.isSafeInteger(bit) || bit < 0 || bit >= type.size
      || typeof this.inputs[input] === 'string') {
      if (Object.values(this.lesson.graphs).some(({ graph }) => graph.schema === 2)) {
        this.generation += 1
        this.worker.cancel()
        this.invalidateSnapshots(input)
        for (const item of step?.bitFlip ?? []) {
          this.invalidBitFlipInputs.add(item.changed)
          this.invalidateSnapshots(item.changed)
        }
      }
      return { ok: false, diagnostics: [diagnostic('lesson.invalid-input', this.t('learning.runtime.bitFlipSelection', { lng: 'en-US' }), `steps.${stepId}.bit_flip`)] }
    }
    this.generation += 1
    this.worker.cancel()
    this.bitFlips[stepId] = { input, bit }
    for (const item of step?.bitFlip ?? []) this.invalidBitFlipInputs.delete(item.changed)
    this.refreshBitFlips()
    return { ok: true, value: undefined }
  }

  private refreshBitFlips(): void {
    const v2 = Object.values(this.lesson.graphs).some(({ graph }) => graph.schema === 2)
    for (const step of this.lesson.steps) {
      const selection = this.bitFlips[step.id]
      if (!selection) continue
      for (const option of step.bitFlip ?? []) {
        const source = this.inputs[option.input]
        const changed = typeof source === 'string' ? source
          : deriveBitFlip(source, option.input === selection.input ? selection.bit : undefined)
        const previous = this.inputs[option.changed]
        this.inputs[option.changed] = changed
        if (!v2 || typeof previous === 'string' || typeof changed === 'string' || !equalCryptoValues(previous, changed)) {
          this.invalidateSnapshots(option.changed)
        }
      }
    }
  }

  private invalidateSnapshots(input?: string, owner?: string): void {
    const affected = new Set<string>()
    const editingClassicalStep = this.lesson.steps[this.index].classicalEdit !== undefined
    for (const step of this.lesson.steps) {
      const compare = step.visualizer?.compare
      const references = compare ? Object.values(compare.bindings).flatMap((binding) => [binding.baseline, binding.changed])
        : Object.values(step.execute?.bindings ?? {})
      if (step.id === owner || (input !== undefined && compare && this.lesson.graphs[compare.graph].graph.schema !== 2)
        || compare?.keyChange && affected.has(compare.keyChange)
        || references.some((binding) => ('input' in binding && binding.input === input) || ('step' in binding && affected.has(binding.step)))) {
        affected.add(step.id)
        if (editingClassicalStep && step.execute) this.invalidatedByClassicalEdit.add(step.id)
        this.snapshots.delete(step.id)
        if (!step.classicalEdit) this.classicalResults.delete(step.id)
        this.comparisons.delete(step.id)
        this.executionIdentities.delete(step.id)
        this.checkResults.delete(step.id)
        this.acceptedDiagnostics.delete(step.id)
        this.executionDiagnostics.delete(step.id)
        this.operandDiagnostics.delete(step.id)
      }
    }
    this.checkResults.clear()
  }

  private referenceValue(reference: LessonValueReference, side?: 'baseline' | 'changed'): CryptoValue | undefined {
    if ('input' in reference && this.invalidBitFlipInputs.has(reference.input)) return undefined
    const value = 'input' in reference
      ? this.inputs[reference.input]
      : 'constant' in reference
        ? this.lesson.constants[reference.constant]
        : (() => {
          const step = this.lesson.steps.find((step) => step.id === reference.step)
          const snapshot = side && step?.visualizer?.compare
            ? this.comparisons.get(reference.step)?.executions[side] : this.snapshots.get(reference.step)
          const graphId = step?.visualizer?.compare?.graph ?? step?.execute?.graph
          const graph = graphId ? this.lesson.graphs[graphId] : undefined
          return snapshot?.outputs[graph?.outputAliases?.[reference.output] ?? reference.output]
        })()
    return value && typeof value !== 'string' ? value : undefined
  }

  private async executeComparison(stepId: string, owner = stepId, generation = this.generation): Promise<Result<LessonSessionState>> {
    const prepared = prepareLessonComparison(this.lesson, stepId,
      (reference, side) => this.referenceValue(reference, side), (id) => this.comparisons.has(id))
    if (!prepared.ok) return prepared
    const request = ++this.request
    const requestId = `${stepId}-${request}`
    const response = await this.worker.execute({
      requestId,
      kind: 'compare',
      payload: prepared.value,
    }).result
    if (!this.isCurrent(owner, generation) || request !== this.request) return this.cancelled(owner)
    if (response.kind === 'comparison') {
      this.comparisons.set(stepId, response.comparison)
      this.executionDiagnostics.delete(stepId)
      this.executionIdentities.set(stepId, requestId)
      return { ok: true, value: this.state() }
    }
    if (response.kind === 'diagnostic') {
      const outcome = response.diagnostics[0]
      if (outcome) this.executionDiagnostics.set(stepId, outcome)
      return { ok: true, value: this.state() }
    }
    return this.cancelled(stepId)
  }

  private isCurrent(stepId: string, generation: number): boolean {
    return this.lesson.steps[this.index]?.id === stepId && this.generation === generation
  }

  private cancelled(stepId: string): Result<never> {
    return { ok: false, diagnostics: [diagnostic('lesson.execution-cancelled', this.t('learning.runtime.lesson.execution-cancelled', { lng: 'en-US' }), `steps.${stepId}`)] }
  }

  private evaluateCheck(stepId: string): void {
    const check = this.lesson.steps.find((step) => step.id === stepId)?.check
    if (!check || check.kind !== 'equal') return
    const actual = this.referenceValue(check.actual)
    const expected = this.referenceValue(check.expected)
    if (!actual || !expected) return
    const matched = equalCryptoValues(actual, expected)
    this.checkResults.set(stepId, { kind: 'equal', matched, feedback: matched ? check.feedback.match : check.feedback.mismatch })
  }

  private awaitsExecution(step: CompiledLesson['steps'][number], revalidate = false): boolean {
    return step.execute !== undefined && !step.visualizer?.compare && !this.snapshots.has(step.id)
      && !this.acceptedDiagnostics.has(step.id) && !this.executionDiagnostics.has(step.id)
      && (revalidate || !this.operandDiagnostics.get(step.id)?.execution)
  }

  private executionPrerequisite(id: string, owner: CompiledLesson['steps'][number], forOperand = false) {
    if (id === owner.id) return undefined
    const step = this.lesson.steps.find((candidate) => candidate.id === id)
    if (!step?.execute || !this.awaitsExecution(step, true) || this.lesson.graphs[step.execute.graph].graph.schema !== 2) return undefined
    return this.invalidatedByClassicalEdit.has(id) || (forOperand
      && (owner.classicalEdit || step.classicalEdit || this.invalidatedByClassicalEdit.has(owner.id))) ? step : undefined
  }

  private async restorePrerequisite(
    prerequisite: CompiledLesson['steps'][number],
    owner: CompiledLesson['steps'][number],
    generation: number,
  ): Promise<StepExecutionResult> {
    const result = await this.executeStep(prerequisite, owner, generation)
    return this.isCurrent(owner.id, generation) ? result : this.cancelled(owner.id)
  }

  private async completeStep(
    step: CompiledLesson['steps'][number],
    generation: number,
  ): Promise<Result<LessonSessionState>> {
    const bindings: unknown[] = step.check?.kind === 'equal' ? [step.check.actual, step.check.expected] : []
    if (step.visualizer?.id === 'classical-cipher@1') bindings.push(...Object.values(step.visualizer.bindings ?? {}))
    const owners = new Set<string>()
    for (const binding of bindings) {
      if (binding && typeof binding === 'object' && 'step' in binding && typeof binding.step === 'string') {
        owners.add(binding.step)
      }
    }
    for (const id of owners) {
      const prerequisite = this.executionPrerequisite(id, step)
      if (!prerequisite) continue
      const result = await this.restorePrerequisite(prerequisite, step, generation)
      if (!this.isCurrent(step.id, generation)) return this.cancelled(step.id)
      if (!result.ok || result.preflightBlocked) return result
    }
    this.evaluateCheck(step.id)
    return { ok: true, value: this.state() }
  }

  selectChoice(optionId: string): Result<LessonSessionState> {
    const step = this.lesson.steps[this.index]
    const check = step.check
    if (!check || check.kind !== 'choice') {
      return { ok: false, diagnostics: [diagnostic('lesson.invalid-input', this.t('learning.runtime.missingChoiceCheck', { lng: 'en-US' }), `steps.${step.id}.check`)] }
    }
    const option = check.options.find((item) => item.id === optionId)
    if (!option) {
      return { ok: false, diagnostics: [diagnostic('lesson.invalid-input', this.t('learning.runtime.invalidChoice', { lng: 'en-US' }), `steps.${step.id}.check.options`)] }
    }
    this.checkResults.set(step.id, { kind: 'choice', selected: option.id, correct: option.id === check.correct, feedback: option.feedback })
    return { ok: true, value: this.state() }
  }

  async previous(): Promise<LessonSessionState> {
    this.generation += 1
    this.worker.cancel()
    this.index = Math.max(0, this.index - 1)
    const step = this.lesson.steps[this.index]
    if (step.visualizer?.compare) {
      const result = await this.executeComparison(step.id)
      return result.ok ? result.value : this.state()
    }
    const result = await this.enter()
    return result.ok ? result.value : this.state()
  }

  async enter(): Promise<Result<LessonSessionState>> {
    const step = this.lesson.steps[this.index]
    if (step.visualizer?.compare && !this.comparisons.has(step.id)) return this.executeComparison(step.id)
    if (this.awaitsExecution(step)) return this.executeCurrentStep(step)
    return this.completeStep(step, this.generation)
  }

  async runStepAction(stepId: string, { retryExecution = false } = {}): Promise<Result<LessonSessionState>> {
    const step = this.lesson.steps[this.index]
    if (step.id !== stepId) return this.cancelled(stepId)
    return retryExecution ? this.executeCurrentStep(step) : this.openStep(this.index)
  }

  async openStep(index: number): Promise<Result<LessonSessionState>> {
    this.moveTo(index)
    const step = this.lesson.steps[index]
    const generation = this.generation
    const pending = this.prepareDependencies(step, step, generation)
    if (pending) {
      const blocked = await pending
      if (!this.isCurrent(step.id, generation)) return this.cancelled(step.id)
      if (blocked) return blocked
    }
    const presentation = this.prepareDependencies(step, step, generation, true)
    if (!presentation) return this.enter()
    const unavailable = await presentation
    if (!this.isCurrent(step.id, generation)) return this.cancelled(step.id)
    if (unavailable?.ok === false && unavailable.diagnostics.some(({ code }) => code === 'lesson.execution-cancelled')) return unavailable
    const entered = await this.enter()
    return entered.ok && unavailable && !unavailable.ok ? unavailable : entered
  }

  private prepareDependencies(step: CompiledStep, owner: CompiledStep, generation: number, auxiliary = false): Promise<StepExecutionResult | undefined> | undefined {
    let dependencies: Set<string> | undefined
    const comparison = step.visualizer?.compare
    const addOwner = (id: string) => {
      if (id === step.id || this.snapshots.has(id) || this.comparisons.has(id)) return
      // Keep existing field-level validation and captured results for invalidated classical operands.
      if (!comparison && step === owner && this.invalidatedByClassicalEdit.has(id)) return
      (dependencies ??= new Set()).add(id)
    }
    const addBinding = (binding: unknown) => {
      if (binding && typeof binding === 'object' && 'step' in binding && typeof binding.step === 'string') addOwner(binding.step)
    }
    if (auxiliary) {
      if (step.overlay) addOwner(step.overlay.step)
      if (step.check?.kind === 'equal') {
        addBinding(step.check.actual)
        addBinding(step.check.expected)
      }
      Object.values(step.visualizer?.bindings ?? {}).forEach(addBinding)
    } else if (comparison && !this.comparisons.has(step.id)) {
      if (comparison.keyChange) addOwner(comparison.keyChange)
      for (const { baseline, changed } of Object.values(comparison.bindings)) {
        addBinding(baseline)
        addBinding(changed)
      }
    } else if (!comparison && !this.snapshots.has(step.id)) {
      Object.values(step.execute?.bindings ?? {}).forEach(addBinding)
    }
    if (dependencies) return this.prepareOwners(dependencies, owner, generation, auxiliary)
  }

  private async prepareOwners(dependencies: ReadonlySet<string>, owner: CompiledStep, generation: number, auxiliary: boolean): Promise<StepExecutionResult | undefined> {
    let failure: StepExecutionResult | undefined
    for (const id of dependencies) {
      if (this.snapshots.has(id) || this.comparisons.has(id)) continue
      const blocked = await this.prepareOwner(id, owner, generation)
      if (!this.isCurrent(owner.id, generation)) return this.cancelled(owner.id)
      if (blocked && !auxiliary) return blocked
      if (blocked?.ok === false) {
        if (blocked.diagnostics.some(({ code }) => code === 'lesson.execution-cancelled')) return blocked
        failure ??= blocked
      }
    }
    return failure
  }

  private async prepareOwner(id: string, owner: CompiledStep, generation: number): Promise<StepExecutionResult | undefined> {
    const prerequisite = this.lesson.steps.find((candidate) => candidate.id === id)!
    let failure = this.executionDiagnostics.get(id) ?? this.acceptedDiagnostics.get(id)
    if (!failure) {
      const pending = this.prepareDependencies(prerequisite, owner, generation)
      if (pending) {
        const blocked = await pending
        if (blocked) return blocked
      }
      if (!this.isCurrent(owner.id, generation)) return this.cancelled(owner.id)
      const result: StepExecutionResult = prerequisite.visualizer?.compare
        ? await this.executeComparison(id, owner.id, generation)
        : await this.executeStep(prerequisite, owner, generation)
      if (!result.ok) return result
      if (result.preflightBlocked && this.operandDiagnostics.has(owner.id)) return result
      failure = this.executionDiagnostics.get(id) ?? this.acceptedDiagnostics.get(id) ?? this.operandDiagnostics.get(id)?.diagnostic
    }
    if (failure) return { ok: false, diagnostics: [failure] }
  }

  finishBeforeNext(): Promise<Result<LessonSessionState> | undefined> | undefined {
    const current = this.lesson.steps[this.index]
    if (current.visualizer?.compare && !this.comparisons.has(current.id)) return this.openStep(this.index)
    if (!current.classicalEdit && this.awaitsExecution(current)) return this.executeCurrentStep(current)
    const pending = this.pendingClassicalExecution
    if (current.classicalEdit && pending?.generation === this.generation) {
      return pending.result.then((result) => {
        if (!this.isCurrent(current.id, pending.generation)) return this.cancelled(current.id)
        if (!result.ok || this.index === this.lesson.steps.length - 1 || !this.snapshots.has(current.id)) return result
      })
    }
  }

  async next(): Promise<Result<LessonSessionState>> {
    const pending = this.finishBeforeNext()
    if (pending) {
      const result = await pending
      if (result) return result
    }
    this.moveTo(Math.min(this.lesson.steps.length - 1, this.index + 1))
    const step = this.lesson.steps[this.index]
    if (step.visualizer?.compare) return this.executeComparison(step.id)
    return this.executeCurrentStep(step)
  }

  private moveTo(index: number): void {
    if (index !== this.index) {
      this.generation += 1
      this.worker.cancel()
      this.index = index
    }
  }

  private async executeCurrentStep(step: CompiledLesson['steps'][number]): Promise<Result<LessonSessionState>> {
    const pending = this.pendingClassicalExecution
    if (step.classicalEdit && pending?.generation === this.generation) return pending.result
    const generation = ++this.generation
    const request = this.request
    const result = this.executeStep(step, step, generation)
    if (!step.classicalEdit || this.request === request) return result
    this.pendingClassicalExecution = { generation, result }
    try {
      return await result
    } finally {
      if (this.pendingClassicalExecution?.result === result) this.pendingClassicalExecution = undefined
    }
  }

  private async executeStep(
    step: CompiledLesson['steps'][number],
    owner: CompiledLesson['steps'][number],
    generation: number,
  ): Promise<StepExecutionResult> {
    if (!step.execute || this.snapshots.has(step.id)) {
      return step.id === owner.id ? this.completeStep(step, generation) : { ok: true, value: this.state() }
    }
    this.acceptedDiagnostics.delete(step.id)
    this.executionDiagnostics.delete(step.id)
    if (this.alphabetDiagnostics.has(step.id)) return { ok: true, value: this.state() }
    const graph = this.lesson.graphs[step.execute.graph]
    const alphabet = this.editedAlphabets.get(step.id)
    const executionGraph = alphabet ? {
      ...graph.graph, alphabetMappings: graph.graph.alphabetMappings?.map((mapping) => mapping.id === alphabet.id ? alphabet : mapping),
    } : graph.graph
    const inputs: Record<string, CryptoValue> = {}
    const missing: [string, LessonValueReference][] = []
    for (const [targetPort, binding] of Object.entries(step.execute.bindings)) {
      const value = this.referenceValue(binding)
      if (value) inputs[targetPort] = cloneValue(value)
      else missing.push([targetPort, binding])
    }
    const edit = step.classicalEdit
    const restoring = owner.id !== step.id
    const nodes = edit ? [edit.node]
      : this.invalidatedByClassicalEdit.has(step.id) || (restoring && owner.classicalEdit)
        ? executionGraph.nodes.filter(({ operation }) => operation?.startsWith('classical.'))
        : []
    const validateDraft = (): StepExecutionResult | undefined => {
      for (const node of nodes) {
        const outcome = validateClassicalOperands(executionGraph, node, inputs)
        if (!outcome) continue
        const inputFor = (port: string) => {
          const source = node.inputs?.[port]
          const binding = source && step.execute?.bindings[`${source.node}.${source.port}`]
          return binding && 'input' in binding ? binding.input : undefined
        }
        const inputsInError = [inputFor(outcome.path)]
        if (outcome.code === 'cipher.unmapped-symbol') inputsInError.push(inputFor('policy'))
        const field = (editor: CompiledLesson['steps'][number]) =>
          inputsInError.find((id) => id && editor.inputs?.some(({ input }) => input === id))
        const input = edit && field(step)
        if (input || edit?.alphabet) this.operandDiagnostics.set(step.id, { input, diagnostic: outcome })
        else this.operandDiagnostics.set(step.id, { diagnostic: outcome, execution: true })
        if (restoring && owner.classicalEdit) {
          const sharedInput = field(owner)
          if (sharedInput) this.operandDiagnostics.set(owner.id, { input: sharedInput, diagnostic: outcome })
        }
        return { ok: true, value: this.state(), preflightBlocked: true }
      }
    }
    const missingResult = (binding: LessonValueReference): Result<LessonSessionState> => {
      const inputDiagnostic = 'input' in binding ? this.inputDiagnostics[binding.input] : undefined
      if (!(inputDiagnostic && step.classicalEdit && 'input' in binding && step.inputs?.some(({ input }) => input === binding.input))) {
        this.executionDiagnostics.set(step.id, inputDiagnostic ??
          diagnostic('lesson.missing-step-result', this.t('learning.runtime.lesson.missing-step-result', { lng: 'en-US' }), `steps.${step.id}`))
      }
      return { ok: true, value: this.state() }
    }
    if (edit) {
      const invalidInput = missing.find(([, binding]) => 'input' in binding)
      if (invalidInput) return missingResult(invalidInput[1])
    }
    const invalidDraft = validateDraft()
    if (invalidDraft) return invalidDraft
    for (const [targetPort, binding] of missing) {
      if ('step' in binding && graph.graph.schema === 2) {
        const prerequisite = this.executionPrerequisite(binding.step, owner, true)
        if (prerequisite) {
          const restored = await this.restorePrerequisite(prerequisite, owner, generation)
          if (!this.isCurrent(owner.id, generation)) return this.cancelled(owner.id)
          if (!restored.ok) return restored
          if (restored.preflightBlocked) {
            if (step.id === owner.id && !owner.classicalEdit) {
              const missing = diagnostic('lesson.missing-step-result', this.t('learning.runtime.lesson.missing-step-result', { lng: 'en-US' }), `steps.${step.id}`)
              this.operandDiagnostics.set(step.id, { diagnostic: missing, execution: true })
              return { ...restored, value: this.state() }
            }
            return restored
          }
        }
      }
      const value = this.referenceValue(binding)
      if (!value) return missingResult(binding)
      inputs[targetPort] = cloneValue(value)
      const invalidDraft = validateDraft()
      if (invalidDraft) return invalidDraft
    }
    this.operandDiagnostics.delete(step.id)
    const request = ++this.request
    const requestId = `${step.id}-${request}`
    const response = await this.worker.execute({
      requestId,
      kind: 'execute',
      payload: {
        graph: executionGraph,
        ...(alphabet ? {} : { compiledGraphId: `${this.graphGeneration}:${step.execute.graph}` }),
        inputs,
        ...(this.lesson.limits ? { limits: this.lesson.limits } : {}),
      },
    }).result
    if (!this.isCurrent(owner.id, generation) || request !== this.request) return this.cancelled(owner.id)
    if (response.kind === 'snapshot') {
      this.snapshots.set(step.id, response.snapshot)
      this.invalidatedByClassicalEdit.delete(step.id)
      if (executionGraph.nodes.some(({ operation }) => operation?.startsWith('classical.'))) {
        this.classicalResults.set(step.id, { graph: executionGraph, inputs, snapshot: response.snapshot, identity: requestId })
      }
      this.executionIdentities.set(step.id, requestId)
      if (step.id === owner.id) return this.completeStep(step, generation)
      return { ok: true, value: this.state() }
    }
    if (response.kind === 'diagnostic') {
      const outcome = response.diagnostics[0]
      if (outcome) {
        const diagnostics = step.acceptedErrorCodes?.includes(outcome.code)
          ? this.acceptedDiagnostics
          : this.executionDiagnostics
        diagnostics.set(step.id, outcome)
      }
      return { ok: true, value: this.state() }
    }
    return this.cancelled(step.id)
  }

  dispose(): void {
    this.generation += 1
    this.worker.dispose()
  }
}

export const createBrowserLessonSession = (
  documents: LessonDocuments,
  requestedLocale: string,
  t: TFunction<'translations'>,
  catalog?: VisualizerCatalog,
): Result<BrowserLessonSession> => {
  const compiled = compileLesson(documents, catalog)
  if (!compiled.ok) return compiled
  const locale = compiled.value.locales[requestedLocale] ? requestedLocale : compiled.value.defaultLocale
  return { ok: true, value: new BrowserLessonSession(compiled.value, locale, t) }
}
