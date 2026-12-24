import type { Diagnostic, SourceOrigin } from '../crypto_graph'
import { compileDocument } from '../document_profile'

export const validateLessonMarkdown = (
  source: string,
  path: string,
  span?: SourceOrigin,
): readonly Diagnostic[] => {
  const result = compileDocument(source, { kind: 'lesson' })
  return result.ok ? [] : result.issues.map(({ message, location }): Diagnostic => ({
    code: 'lesson.unsafe-markdown',
    message,
    path,
    ...(span ? { span } : {}),
    details: location?.start.line === undefined ? {} : { documentLine: location.start.line + 1 },
  }))
}
