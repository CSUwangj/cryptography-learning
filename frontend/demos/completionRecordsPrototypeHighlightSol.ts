import { css } from '@emotion/react'
import type { HighlightOption } from './completionRecordsPrototypeHighlightTypes'

export const solHighlightStyles: HighlightOption[] = [
  {
    id: 'sol-ornate-1',
    css: css`
      &::before {
        --sol-gilt-stroke: linear-gradient(var(--proto-h3), var(--proto-h3));

        content: '';
        position: absolute;
        inset: 4px;
        pointer-events: none;
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--proto-h3) 52%, var(--completion-recorded));
        background:
          var(--sol-gilt-stroke) left top / 8px 2px,
          var(--sol-gilt-stroke) left top / 2px 8px,
          var(--sol-gilt-stroke) right top / 8px 2px,
          var(--sol-gilt-stroke) right top / 2px 8px,
          var(--sol-gilt-stroke) left bottom / 8px 2px,
          var(--sol-gilt-stroke) left bottom / 2px 8px,
          var(--sol-gilt-stroke) right bottom / 8px 2px,
          var(--sol-gilt-stroke) right bottom / 2px 8px;
        background-repeat: no-repeat;
      }
    `,
  },
]
