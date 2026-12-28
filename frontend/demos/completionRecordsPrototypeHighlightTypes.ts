// Throwaway contract for the #169 earliest-completion highlight prototype.
import type { SerializedStyles } from '@emotion/react'

export type HighlightOption = {
  id: string
  css: SerializedStyles | null
}
