import type { CompletionRecordsMatrix } from './domain'

export type CompiledExpression =
  | { valid: true, regex: RegExp }
  | { valid: false }

export const compileExpression = (expression: string): CompiledExpression => {
  try {
    return { valid: true, regex: new RegExp(expression) }
  } catch {
    return { valid: false }
  }
}

export const rowsMatching = (
  rows: CompletionRecordsMatrix['rows'],
  regex: RegExp,
): CompletionRecordsMatrix['rows'] => rows.filter((row) => regex.test(row.studentId))

export const displayedTotals = (matrix: CompletionRecordsMatrix) => ({
  users: matrix.rows.length,
  observedLabs: matrix.labIds.filter((_, index) =>
    matrix.rows.some((row) => row.cells[index]?.state === 'recorded'),
  ).length,
  records: matrix.rows.reduce((count, row) =>
    count + row.cells.filter((cell) => cell.state === 'recorded').length, 0),
})
