import { css } from '@emotion/react'
import type { HighlightOption } from './completionRecordsPrototypeHighlightTypes'

export const youHighlightStyles: HighlightOption[] = [
  {
    id: 'you-plain-1',
    css: css`
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--proto-h1) 62%, transparent);
      outline: 1px solid color-mix(in srgb, var(--proto-h1) 22%, transparent);
      outline-offset: -4px;

      body.bp6-dark & {
        outline-color: color-mix(in srgb, var(--proto-h1) 35%, transparent);
      }
    `,
  },
]
