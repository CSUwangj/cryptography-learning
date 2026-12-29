import { css } from '@emotion/react'
import type { SerializedStyles } from '@emotion/react'
import type { CompletionRecordsMatrix } from './domain'

export type HighlightOption = {
  id: string
  css: SerializedStyles | null
}

// Display order: hide option first, then plain styles, then ornate styles.
export const HIGHLIGHT_OPTIONS: HighlightOption[] = [
  {
    id: 'none',
    css: null,
  },
  {
    id: 'you-plain-1',
    css: css`
      box-shadow: inset 0 0 0 1px var(--completion-highlight-inset-line);
      outline: 1px solid var(--completion-highlight-inset-outline);
      outline-offset: -4px;
    `,
  },
  {
    id: 'astra-plain-2',
    css: css`
      background-image: linear-gradient(
        var(--completion-highlight-gold),
        var(--completion-highlight-gold)
      );
      background-position: center bottom 4px;
      background-repeat: no-repeat;
      background-size: 22px 2px;
    `,
  },
  {
    id: 'astra-plain-3',
    css: css`
      background-image: linear-gradient(
        225deg,
        var(--completion-highlight-ink-soft) 7px,
        transparent 7.5px
      );
    `,
  },
  {
    id: 'astra-ornate-2',
    css: css`
      background-image:
        radial-gradient(
          circle,
          var(--completion-recorded) 8.5px,
          var(--completion-highlight-ink) 9px 10px,
          var(--completion-recorded) 10.5px 11px,
          transparent 11.5px 13px,
          var(--completion-recorded) 13.5px
        ),
        repeating-conic-gradient(
          from -4deg,
          var(--completion-highlight-gold) 0deg 8deg,
          transparent 8deg 15deg
        ),
        linear-gradient(
          var(--completion-highlight-gold),
          var(--completion-highlight-gold)
        );
      background-position: center;
      background-repeat: no-repeat;
      background-size: 28px 28px, 28px 28px, calc(100% - 8px) 1px;
    `,
  },
  {
    id: 'astra-ornate-3',
    css: css`
      &::before,
      &::after {
        --astra-leaf: transparent 30%, var(--completion-highlight-ink) 35% 65%, transparent 70%;
        background:
          linear-gradient(
            var(--completion-highlight-gold),
            var(--completion-highlight-gold)
          ) center / 1px 100% no-repeat,
          linear-gradient(45deg, var(--astra-leaf)) left top / 4px 5px repeat-y,
          linear-gradient(-45deg, var(--astra-leaf)) right top / 4px 5px repeat-y;
        content: '';
        height: 20px;
        inset-block: 0;
        margin-block: auto;
        pointer-events: none;
        position: absolute;
        width: 9px;
      }

      &::before {
        left: max(4px, 50% - 24px);
        transform: rotate(-12deg);
      }

      &::after {
        right: max(4px, 50% - 24px);
        transform: rotate(12deg);
      }
    `,
  },
  {
    id: 'sol-ornate-1',
    css: css`
      &::before {
        --sol-gilt-stroke: linear-gradient(
          var(--completion-highlight-gold),
          var(--completion-highlight-gold)
        );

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
        box-shadow: inset 0 0 0 1px color-mix(
          in srgb,
          var(--completion-highlight-gold) 52%,
          var(--completion-recorded)
        );
        content: '';
        inset: 4px;
        pointer-events: none;
        position: absolute;
      }
    `,
  },
]

export const DEFAULT_HIGHLIGHT_ID = 'you-plain-1'

export const DEFAULT_HIGHLIGHT_OPTION = HIGHLIGHT_OPTIONS.find(
  (option) => option.id === DEFAULT_HIGHLIGHT_ID,
) ?? HIGHLIGHT_OPTIONS[0]

export const earliestCellKeys = (
  rows: CompletionRecordsMatrix['rows'],
  labIds: string[],
): Set<string> => {
  const minSeconds: Array<number | null> = labIds.map(() => null)
  rows.forEach((row) => {
    row.cells.forEach((cell, index) => {
      if (cell.state !== 'recorded') return
      const seconds = Math.floor(Date.parse(cell.completedAt) / 1000)
      const current = minSeconds[index]
      if (current === null || seconds < current) minSeconds[index] = seconds
    })
  })
  const earliest = new Set<string>()
  rows.forEach((row) => {
    row.cells.forEach((cell, index) => {
      if (cell.state !== 'recorded') return
      const seconds = Math.floor(Date.parse(cell.completedAt) / 1000)
      if (seconds === minSeconds[index]) {
        earliest.add(`${row.studentId}\u0000${labIds[index]}`)
      }
    })
  })
  return earliest
}
