import { css } from '@emotion/react'
import type { HighlightOption } from './completionRecordsPrototypeHighlightTypes'

export const astraHighlightStyles: HighlightOption[] = [
  {
    id: 'astra-plain-2',
    css: css`
      background-image: linear-gradient(var(--proto-h3), var(--proto-h3));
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
        var(--proto-h2) 7px,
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
          var(--proto-h1) 9px 10px,
          var(--completion-recorded) 10.5px 11px,
          transparent 11.5px 13px,
          var(--completion-recorded) 13.5px
        ),
        repeating-conic-gradient(
          from -4deg,
          var(--proto-h3) 0deg 8deg,
          transparent 8deg 15deg
        ),
        linear-gradient(var(--proto-h3), var(--proto-h3));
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
        --astra-leaf: transparent 30%, var(--proto-h1) 35% 65%, transparent 70%;
        background:
          linear-gradient(var(--proto-h3), var(--proto-h3)) center / 1px 100% no-repeat,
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
]
