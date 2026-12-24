import type { Diagnostic } from '../../crypto_graph'
import { compileDocument } from '../../document_profile'

export const validateLabMarkdown = (source: string, file = 'document.md'): { ok: boolean, diagnostics: readonly Diagnostic[] } => {
  const result = compileDocument(source)
  return result.ok ? { ok: true, diagnostics: [] } : {
    ok: false,
    diagnostics: result.issues.map(({ kind, message, location }) => ({
      code: kind === 'invalid-math' ? 'lab.invalid-math' : 'lab.invalid-document',
      message,
      path: kind,
      ...(location?.start.line === undefined ? {} : {
        span: { file, line: location.start.line + 1, column: (location.start.character ?? 0) + 1 },
      }),
      details: { file },
    })),
  }
}
