import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { SerializedStyles } from '@emotion/react'
import styled from '@emotion/styled'
import { Button, InputGroup, Intent, Tooltip } from '@blueprintjs/core'
import { IconNames } from '@blueprintjs/icons'
import { useTranslation } from 'react-i18next'
import { downloadCompletionRecordsCsv } from '../src/completion_board'
import { applicationIcons } from '../src/ui'
import {
  prototypeDefaultExpression,
  prototypeMatrix,
  type PrototypeCompletionMatrix,
} from './completionRecordsPrototypeFixture'
import { astraHighlightStyles } from './completionRecordsPrototypeHighlightAstra'
import { presetHighlightOptions } from './completionRecordsPrototypeHighlightPresets'
import { solHighlightStyles } from './completionRecordsPrototypeHighlightSol'
import type { HighlightOption } from './completionRecordsPrototypeHighlightTypes'
import { youHighlightStyles } from './completionRecordsPrototypeHighlightYou'

// Throwaway #169 prototype: collapsible User ID regex panel (B styling under the
// summary) and a curated earliest-cell highlight picker.

type InitialPrototypeState = {
  highlightId: string
  deploymentDefault: string | undefined
  initialExpression: string
  filterExpanded: boolean
}

// Display order: hide option first, then plain styles, then ornate styles.
const highlightOptions: HighlightOption[] = [
  ...presetHighlightOptions,
  ...youHighlightStyles,
  ...astraHighlightStyles,
  ...solHighlightStyles,
]
const DEFAULT_HIGHLIGHT_ID = 'you-plain-1'
const defaultHighlightOption = highlightOptions.find((option) => option.id === DEFAULT_HIGHLIGHT_ID)
  ?? highlightOptions[0]
const exampleValues = {
  search: '2026',
  idA: '2026-ada',
  idB: 'ext-18002026',
  anchored: '^2026',
}

const INPUT_ID = 'completion-user-filter'
const HELP_ID = 'completion-user-filter-help'
const STATUS_ID = 'completion-user-filter-status'
const ERROR_ID = 'completion-user-filter-error'
const FILTER_BODY_ID = 'completion-user-filter-body'
const HIGHLIGHT_LIST_ID = 'completion-highlight-options'
const HIGHLIGHT_CONTROL_LABEL_ID = 'completion-highlight-label'
const HIGHLIGHT_TRIGGER_TEXT_ID = 'completion-highlight-trigger-label'

const visuallyHidden: React.CSSProperties = {
  border: 0,
  clip: 'rect(0 0 0 0)',
  height: 1,
  margin: -1,
  overflow: 'hidden',
  padding: 0,
  position: 'absolute',
  width: 1,
  whiteSpace: 'nowrap',
}

const formatCompletionTime = (value: string, language: string): string =>
  new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(value))

const renderInlineCode = (text: string): React.ReactNode[] =>
  text.split('`').map((part, index) =>
    index % 2 === 1
      ? <code key={index}>{part}</code>
      : <React.Fragment key={index}>{part}</React.Fragment>,
  )

type CompiledExpression =
  | { valid: true, regex: RegExp }
  | { valid: false }

const compileExpression = (expression: string): CompiledExpression => {
  try {
    return { valid: true, regex: new RegExp(expression) }
  } catch {
    return { valid: false }
  }
}

const rowsMatching = (
  rows: PrototypeCompletionMatrix['rows'],
  regex: RegExp,
): PrototypeCompletionMatrix['rows'] => rows.filter((row) => regex.test(row.userId))

const earliestCellKeys = (
  rows: PrototypeCompletionMatrix['rows'],
  labIds: string[],
): Set<string> => {
  const minSeconds: Array<number | null> = labIds.map(() => null)
  rows.forEach((row) => {
    row.cells.forEach((cell, index) => {
      if (cell.state !== 'recorded') return
      const seconds = Math.floor(new Date(cell.completedAt).getTime() / 1000)
      const current = minSeconds[index]
      if (current === null || seconds < current) minSeconds[index] = seconds
    })
  })
  const earliest = new Set<string>()
  rows.forEach((row) => {
    row.cells.forEach((cell, index) => {
      if (cell.state !== 'recorded') return
      const seconds = Math.floor(new Date(cell.completedAt).getTime() / 1000)
      if (seconds === minSeconds[index]) earliest.add(`${row.userId}\u0000${labIds[index]}`)
    })
  })
  return earliest
}

const totalsFor = (
  rows: PrototypeCompletionMatrix['rows'],
  labIds: string[],
) => ({
  users: rows.length,
  observedLabs: labIds.filter((_, index) =>
    rows.some((row) => row.cells[index]?.state === 'recorded'),
  ).length,
  records: rows.reduce((count, row) =>
    count + row.cells.filter((cell) => cell.state === 'recorded').length, 0),
})

const replaceUrlParams = (changes: Record<string, string | null>) => {
  const params = new URLSearchParams(window.location.search)
  Object.entries(changes).forEach(([key, value]) => {
    if (value === null || value === '') params.delete(key)
    else params.set(key, value)
  })
  const query = params.toString()
  window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
}

const nextHighlightId = (currentId: string, delta: number): string => {
  const index = highlightOptions.findIndex((option) => option.id === currentId)
  const base = index < 0 ? 0 : index
  return highlightOptions[(base + delta + highlightOptions.length) % highlightOptions.length].id
}

const readInitialState = (): InitialPrototypeState => {
  const params = new URLSearchParams(window.location.search)
  const rawDefault = params.get('default')
  const deploymentDefault = rawDefault === null
    ? prototypeDefaultExpression
    : rawDefault === 'none' || rawDefault === ''
      ? undefined
      : rawDefault
  const initialExpression = deploymentDefault ?? ''
  const requestedHighlight = params.get('highlight')
  const highlightId = highlightOptions.some((option) => option.id === requestedHighlight)
    ? requestedHighlight as string
    : DEFAULT_HIGHLIGHT_ID
  return {
    highlightId,
    deploymentDefault,
    initialExpression,
    filterExpanded: params.get('filterOpen') === '1' || !compileExpression(initialExpression).valid,
  }
}

const monoFont = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

const PageRoot = styled.div`
  --proto-h1: #1b6243;
  --proto-h2: #26302c;
  --proto-h3: #8a5a00;
  --proto-error: #9f2f2f;
  --proto-error-bg: #fbecec;
  min-height: 100%;

  body.bp6-dark & {
    --proto-h1: #a7f3d0;
    --proto-h2: #f5f8fa;
    --proto-h3: #f2c879;
    --proto-error: #ffb4b4;
    --proto-error-bg: rgba(159, 47, 47, 0.28);
  }
`

const Register = styled.section`
  box-sizing: border-box;
  color: var(--completion-text);
  margin: 0 auto;
  max-width: 1100px;
  padding: 40px clamp(16px, 4vw, 48px) 190px;
  width: 100%;
`

const Metadata = styled.p`
  border-bottom: 1px solid var(--completion-border);
  color: var(--completion-muted);
  font-size: 0.8125rem;
  margin: 0;
  overflow-wrap: anywhere;
  padding-bottom: 12px;
`

const Heading = styled.h1`
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 3.25rem;
  font-weight: 600;
  margin: 24px 0 8px;

  @media (max-width: 480px) {
    font-size: 2rem;
  }
`

const Notice = styled.p`
  color: var(--completion-muted);
  line-height: 1.5;
  margin: 0;
  max-width: 42rem;
`

const DoubleRule = styled.div`
  border-bottom: 3px double var(--completion-rule);
  margin: 26px 0 20px;
`

const Totals = styled.dl`
  display: contents;

  div { border-left: 2px solid var(--completion-accent); padding-left: 10px; }
  dt { color: var(--completion-muted); font-size: 0.8125rem; }
  dd { font-family: Georgia, 'Times New Roman', serif; font-size: 2rem; margin: 3px 0 0; }
`

const Summary = styled.div`
  align-items: end;
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(180px, auto);
  margin: 0 0 22px;

  @media (max-width: 480px) {
    align-items: stretch;
    gap: 10px;
    grid-template-columns: 1fr;
  }
`

const ExportButton = styled(Button)`
  && {
    align-self: stretch;
    background: var(--completion-export);
    border: 1px solid var(--completion-export);
    box-shadow: none;
    color: #fff;
    grid-column: 4;
    min-height: 44px;
  }

  &&:hover:not(:disabled) {
    background: var(--completion-export-hover);
    border-color: var(--completion-export-hover);
  }

  &&:disabled {
    background: var(--completion-export-disabled);
    border-color: var(--completion-export-disabled);
    color: var(--completion-export-disabled-text);
  }

  @media (max-width: 480px) {
    && {
      grid-column: 1;
      width: 100%;
    }
  }
`

const FilterPanel = styled.section`
  background: var(--completion-surface);
  border: 1px solid var(--completion-border);
  box-shadow: 0 1px 0 var(--completion-border);
  margin: 0 0 22px;
`

const FilterPanelHeader = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  justify-content: space-between;
  padding: 12px 18px;

  @media (max-width: 480px) {
    align-items: flex-start;
    padding: 12px 14px;
  }
`

const FilterPanelHeading = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  min-width: 0;
`

const FilterPanelTitle = styled.h2`
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 1.3rem;
  font-weight: 600;
  margin: 0;
`

const FilterPanelHeaderRight = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
`

const FilterChip = styled.span`
  background: var(--completion-header);
  border: 1px solid var(--completion-border);
  border-radius: 3px;
  color: var(--completion-text);
  font-family: ${monoFont};
  font-size: 0.8125rem;
  max-width: min(360px, 56vw);
  overflow: hidden;
  padding: 2px 8px;
  text-overflow: ellipsis;
  white-space: nowrap;

  code {
    background: transparent;
    color: inherit;
    font: inherit;
    padding: 0;
  }

  &[data-invalid='true'] {
    border-color: var(--proto-error);
    color: var(--proto-error);
  }
`

const StatusBadge = styled.span`
  background: var(--completion-recorded);
  border: 1px solid var(--completion-accent);
  border-radius: 999px;
  color: var(--completion-recorded-text);
  font-size: 0.75rem;
  line-height: 1.3;
  padding: 3px 10px;

  &[data-invalid='true'] {
    background: var(--proto-error-bg);
    border-color: var(--proto-error);
    color: var(--proto-error);
  }
`

const FilterPanelBody = styled.div`
  border-top: 1px solid var(--completion-border);
  padding: 14px 18px 16px;

  @media (max-width: 480px) {
    padding: 12px 14px 14px;
  }
`

const FieldLabel = styled.label`
  color: var(--completion-text);
  display: block;
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  margin: 0 0 6px;
  text-transform: uppercase;
`

const RegexField = styled.div`
  flex: 1 1 240px;
  min-width: 0;
`

const RegexInput = styled(InputGroup)<{ $invalid?: boolean }>`
  && {
    width: 100%;
  }

  && .bp6-input {
    font-family: ${monoFont};
    font-size: 0.875rem;
  }

  ${({ $invalid }) => $invalid && `
    && .bp6-input {
      border-color: var(--proto-error);
      box-shadow: inset 0 0 0 1px var(--proto-error);
    }
  `}
`

const FilterPanelRow = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 10px;
`

const ButtonRow = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
`

const HelperText = styled.p`
  color: var(--completion-muted);
  font-size: 0.8125rem;
  line-height: 1.45;
  margin: 0;

  code {
    background: transparent;
    color: var(--completion-text);
    font-family: ${monoFont};
    font-size: 0.9em;
    padding: 0;
  }
`

const FieldMeta = styled.div`
  align-items: baseline;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
  margin-top: 7px;
`

const DefaultNote = styled.span`
  color: var(--completion-muted);
  font-size: 0.75rem;
  line-height: 1.45;

  code {
    background: transparent;
    color: var(--completion-text);
    font-family: ${monoFont};
    font-size: 0.95em;
    padding: 0;
  }
`

const FilterPanelError = styled.p`
  background: var(--proto-error-bg);
  border-left: 3px solid var(--proto-error);
  color: var(--proto-error);
  font-size: 0.8125rem;
  line-height: 1.45;
  margin: 10px 0 0;
  padding: 8px 10px;
`

const InvalidPlaceholder = styled.p`
  border: 1px dashed var(--completion-border);
  color: var(--completion-muted);
  line-height: 1.5;
  margin: 0;
  padding: 20px;
  text-align: center;
`

const EmptyResult = styled.p`
  border: 1px solid var(--completion-border);
  color: var(--completion-muted);
  line-height: 1.5;
  margin: 0;
  padding: 18px;
  text-align: center;
`

const HeaderRow = styled.div`
  align-items: center;
  display: flex;
  gap: 12px 24px;
  justify-content: space-between;

  @media (max-width: 860px) {
    align-items: flex-start;
    flex-direction: column;
  }
`

const HeaderText = styled.div`
  min-width: 0;
`

const Legend = styled.p`
  align-items: center;
  color: var(--completion-muted);
  display: flex;
  flex-wrap: wrap;
  font-size: 0.8125rem;
  gap: 6px 10px;
  line-height: 1.45;
  margin: 0 0 10px;
`

const MatrixScroller = styled.div`
  overflow-x: auto;
  position: relative;
  width: 100%;
`

const Matrix = styled.table`
  border-collapse: collapse;
  min-width: max-content;
  table-layout: fixed;
  width: max-content;

  col:first-of-type { width: 168px; }
  col:not(:first-of-type) { width: 120px; }
  & :where(th, td) {
    border: 1px solid var(--completion-border);
    box-sizing: border-box;
    overflow-wrap: anywhere;
    padding: 11px 14px;
    text-align: center;
  }
  thead th { background: var(--completion-header); font-weight: 600; }
  tbody th { background: var(--completion-row); font-weight: 500; text-align: left; }
  th:first-of-type { left: 0; position: sticky; z-index: 1; }
  thead th:first-of-type { z-index: 2; }
  & :where(td) { background: var(--completion-surface); }
  td[data-recorded='true']:not([data-earliest='true']) {
    background: var(--completion-recorded);
    color: var(--completion-recorded-text);
    font-weight: 700;
  }
`

const EarliestCell = styled.td<{ $styleCss: SerializedStyles }>`
  background: var(--completion-recorded);
  color: var(--completion-recorded-text);
  font-weight: 700;
  position: relative;
  ${({ $styleCss }) => $styleCss}
`

const HighlightSwatch = styled.span<{ $styleCss: SerializedStyles | null }>`
  align-items: center;
  background: var(--completion-recorded);
  border: 1px solid var(--completion-border);
  color: var(--completion-recorded-text);
  display: inline-flex;
  flex: 0 0 auto;
  font-size: 0.8rem;
  font-weight: 700;
  height: 30px;
  justify-content: center;
  position: relative;
  width: 44px;
  ${({ $styleCss }) => $styleCss ?? ''}

  &[data-empty='true'] {
    background: transparent;
    border-color: currentColor;
    border-style: dashed;
    color: inherit;
    font-weight: 400;
    opacity: 0.55;
  }
`

const Switcher = styled.aside`
  align-items: center;
  background: var(--app-text);
  border: 1px solid var(--app-border);
  border-radius: 20px;
  bottom: 14px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
  box-sizing: border-box;
  color: var(--app-page);
  display: flex;
  flex-direction: column;
  gap: 4px;
  left: 50%;
  max-width: calc(100vw - 20px);
  padding: 8px 12px;
  position: fixed;
  transform: translateX(-50%);
  width: max-content;
  z-index: 20;

  @media (max-width: 720px) {
    border-radius: 14px;
  }
`

const SwitcherTitle = styled.div`
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  opacity: 0.78;
  text-transform: uppercase;
`

const SwitcherControls = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  justify-content: center;
  max-width: 100%;
`

const SwitcherButton = styled.button`
  align-items: center;
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 999px;
  color: inherit;
  cursor: pointer;
  display: inline-flex;
  flex: 0 0 auto;
  font: inherit;
  font-size: 0.8125rem;
  height: 26px;
  justify-content: center;
  padding: 0;
  width: 26px;

  &:hover {
    background: color-mix(in srgb, currentColor 14%, transparent);
  }

  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
`

const SwitcherCurrent = styled.span`
  align-items: center;
  display: inline-flex;
  flex: 0 1 auto;
  gap: 6px;
  max-width: min(260px, calc(100vw - 124px));
  min-width: 0;
`

const SwitcherCurrentLabel = styled.span`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const PageHighlightPicker = styled.div`
  align-items: center;
  display: flex;
  flex: 0 0 auto;
  gap: 8px;
  max-width: 100%;
  position: relative;

  @media (max-width: 560px) {
    width: 100%;
  }
`

const HighlightControlLabel = styled.span`
  color: var(--completion-muted);
  flex: 0 0 auto;
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  white-space: nowrap;
`

const HighlightTrigger = styled.button`
  align-items: center;
  background: var(--completion-surface);
  border: 1px solid var(--completion-border);
  border-radius: 4px;
  color: var(--completion-text);
  cursor: pointer;
  display: inline-flex;
  flex: 0 1 auto;
  font: inherit;
  font-size: 0.8125rem;
  gap: 8px;
  max-width: 320px;
  min-width: 0;
  padding: 3px 8px 3px 4px;

  &:hover {
    background: var(--completion-row);
  }

  &:focus-visible {
    outline: 2px solid var(--completion-accent);
    outline-offset: 2px;
  }

  @media (max-width: 560px) {
    flex: 1 1 auto;
    max-width: none;
  }
`

const HighlightTriggerLabel = styled.span`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const HighlightTriggerCaret = styled.span`
  color: var(--completion-muted);
  flex: 0 0 auto;
  font-size: 0.625rem;
`

const PageHighlightMenu = styled.div`
  background: var(--completion-surface);
  border: 1px solid var(--completion-border);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  box-sizing: border-box;
  color: var(--completion-text);
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: min(560px, 68vh);
  overflow-y: auto;
  padding: 8px;
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  width: min(480px, calc(100vw - 32px));
  z-index: 25;

  @media (max-width: 560px) {
    max-height: min(360px, 42vh);
  }
`

const PageHighlightOption = styled.button`
  align-items: center;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  color: inherit;
  cursor: pointer;
  display: grid;
  font: inherit;
  gap: 10px;
  grid-template-columns: auto minmax(0, 1fr);
  padding: 7px 8px;
  text-align: left;
  width: 100%;

  &:hover {
    background: var(--completion-row);
  }

  &:focus-visible {
    outline: 2px solid var(--completion-accent);
    outline-offset: 1px;
  }

  &[data-selected='true'] {
    background: var(--completion-row);
    border-color: var(--proto-h1);
  }
`

const OptionName = styled.span`
  font-size: 0.8125rem;
  font-weight: 600;
`

const SwitcherMeta = styled.span`
  font-size: 0.75rem;
  opacity: 0.82;
  text-align: center;
`

const SwitcherHint = styled.span`
  font-size: 0.6875rem;
  opacity: 0.72;
  text-align: center;

  @media (max-width: 560px) {
    display: none;
  }
`

type FilterPanelProps = {
  expanded: boolean
  onToggle: () => void
  value: string
  defaultExpression: string | undefined
  invalid: boolean
  hasLastValid: boolean
  visibleCount: number | undefined
  totalCount: number
  onChange: (value: string) => void
  onClear: () => void
  onRestore: () => void
}

const CollapsibleFilterPanel: React.FC<FilterPanelProps> = ({
  expanded,
  onToggle,
  value,
  defaultExpression,
  invalid,
  hasLastValid,
  visibleCount,
  totalCount,
  onChange,
  onClear,
  onRestore,
}) => {
  const { t: tp } = useTranslation('completionPrototype')
  const status = invalid || visibleCount === undefined
    ? undefined
    : tp('filter.showing', { visible: visibleCount, total: totalCount })
  const error = !invalid
    ? undefined
    : hasLastValid
      ? tp('filter.invalid')
      : tp('filter.invalidInitial')
  const badge = invalid ? tp('filter.invalidBadge') : status
  const activeValue = value === '' ? tp('filter.allUsers') : value
  const exampleText = renderInlineCode(tp('filter.example', exampleValues))
  const defaultNote = renderInlineCode(
    defaultExpression === undefined || defaultExpression === ''
      ? tp('filter.noDefault')
      : tp('filter.defaultLabel', { value: defaultExpression }),
  )
  const describedBy = [HELP_ID, badge ? STATUS_ID : null, error ? ERROR_ID : null]
    .filter(Boolean)
    .join(' ') || undefined

  return (
    <FilterPanel aria-label={tp('filter.panelTitle')}>
      <FilterPanelHeader>
        <FilterPanelHeading>
          <FilterPanelTitle>{tp('filter.panelTitle')}</FilterPanelTitle>
          {!expanded ? (
            <FilterChip
              data-invalid={invalid ? 'true' : undefined}
              aria-label={tp('filter.activeAria', { value: activeValue })}
            >
              <code>{activeValue}</code>
            </FilterChip>
          ) : null}
        </FilterPanelHeading>
        <FilterPanelHeaderRight>
          {badge ? (
            <StatusBadge
              id={STATUS_ID}
              data-invalid={invalid ? 'true' : undefined}
            >
              {badge}
            </StatusBadge>
          ) : null}
          <Button
            variant='minimal'
            icon={expanded ? IconNames.CHEVRON_UP : IconNames.CHEVRON_DOWN}
            aria-expanded={expanded}
            aria-controls={FILTER_BODY_ID}
            text={expanded ? tp('filter.hide') : tp('filter.show')}
            onClick={onToggle}
          />
        </FilterPanelHeaderRight>
      </FilterPanelHeader>
      <FilterPanelBody id={FILTER_BODY_ID} hidden={!expanded}>
        <FieldLabel htmlFor={INPUT_ID}>{tp('filter.label')}</FieldLabel>
        <FilterPanelRow>
          <RegexField>
            <RegexInput
              id={INPUT_ID}
              value={value}
              fill
              leftIcon={IconNames.FILTER}
              placeholder={tp('filter.placeholder')}
              $invalid={invalid}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              spellCheck={false}
              autoComplete='off'
              onChange={(event) => onChange(event.target.value)}
            />
          </RegexField>
          <ButtonRow role='group' aria-label={tp('filter.actionsLabel')}>
            <Button
              variant='outlined'
              text={tp('filter.clear')}
              disabled={value === ''}
              onClick={onClear}
            />
            <Button
              variant='outlined'
              text={tp('filter.restoreDefault')}
              disabled={value === (defaultExpression ?? '')}
              onClick={onRestore}
            />
          </ButtonRow>
        </FilterPanelRow>
        <HelperText id={HELP_ID}>{exampleText}</HelperText>
        <FieldMeta>
          <DefaultNote>{defaultNote}</DefaultNote>
        </FieldMeta>
        {error ? <FilterPanelError id={ERROR_ID} role='alert'>{error}</FilterPanelError> : null}
      </FilterPanelBody>
    </FilterPanel>
  )
}

const MatrixTable: React.FC<{
  rows: PrototypeCompletionMatrix['rows']
  labIds: string[]
  styleDef: HighlightOption
}> = ({ rows, labIds, styleDef }) => {
  const { t, i18n } = useTranslation()
  const { t: tp } = useTranslation('completionPrototype')
  const earliestCss = styleDef.css
  const earliest = useMemo(
    () => earliestCss === null ? new Set<string>() : earliestCellKeys(rows, labIds),
    [rows, labIds, earliestCss],
  )
  return (
    <MatrixScroller role='region' aria-label={t('completion.matrix')} tabIndex={0}>
      <Matrix>
        <colgroup>
          <col />
          {labIds.map((labId) => <col key={labId} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope='col'>{tp('summary.userId')}</th>
            {labIds.map((labId) => <th key={labId} scope='col'>{labId}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.userId}>
              <th scope='row'>{row.userId}</th>
              {row.cells.map((cell, index) => {
                const labId = labIds[index]
                if (cell.state !== 'recorded') {
                  return (
                    <td key={labId}>
                      <span aria-hidden='true'>{applicationIcons.status.notRecorded}</span>
                      <span style={visuallyHidden}>{t('completion.cellNotRecorded')}</span>
                    </td>
                  )
                }
                const isEarliest = earliest.has(`${row.userId}\u0000${labId}`)
                const cellContent = (
                  <Tooltip
                    content={t('completion.completionTime', {
                      time: formatCompletionTime(cell.completedAt, i18n.language),
                    })}
                  >
                    <span
                      tabIndex={0}
                      aria-label={isEarliest
                        ? tp('highlight.earliestAria', { label: t('completion.cellRecorded') })
                        : t('completion.cellRecorded')}
                    >
                      {applicationIcons.status.recorded}
                    </span>
                  </Tooltip>
                )
                if (isEarliest && earliestCss !== null) {
                  return (
                    <EarliestCell
                      key={labId}
                      $styleCss={earliestCss}
                      data-recorded='true'
                      data-earliest='true'
                    >
                      {cellContent}
                    </EarliestCell>
                  )
                }
                return (
                  <td key={labId} data-recorded='true'>
                    {cellContent}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </Matrix>
    </MatrixScroller>
  )
}

const PageHighlightSelect: React.FC<{
  selected: HighlightOption
  onSelect: (id: string) => void
}> = ({ selected, onSelect }) => {
  const { t: tp } = useTranslation('completionPrototype')
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current?.contains(event.target as Node)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const choose = (id: string) => {
    onSelect(id)
    setOpen(false)
    triggerRef.current?.focus()
  }

  return (
    <PageHighlightPicker ref={containerRef}>
      <HighlightControlLabel id={HIGHLIGHT_CONTROL_LABEL_ID}>
        {tp('highlight.controlLabel')}
      </HighlightControlLabel>
      <HighlightTrigger
        ref={triggerRef}
        type='button'
        aria-haspopup='dialog'
        aria-expanded={open}
        aria-controls={HIGHLIGHT_LIST_ID}
        aria-labelledby={`${HIGHLIGHT_CONTROL_LABEL_ID} ${HIGHLIGHT_TRIGGER_TEXT_ID}`}
        onClick={() => setOpen((value) => !value)}
      >
        <HighlightSwatch
          $styleCss={selected.css}
          data-empty={selected.css === null ? 'true' : undefined}
          aria-hidden='true'
        >
          {selected.css === null ? '—' : applicationIcons.status.recorded}
        </HighlightSwatch>
        <HighlightTriggerLabel id={HIGHLIGHT_TRIGGER_TEXT_ID}>
          {tp(`highlight.options.${selected.id}.name`)}
        </HighlightTriggerLabel>
        <HighlightTriggerCaret aria-hidden='true'>{open ? '▴' : '▾'}</HighlightTriggerCaret>
      </HighlightTrigger>
      {open ? (
        <PageHighlightMenu
          id={HIGHLIGHT_LIST_ID}
          role='dialog'
          aria-label={tp('highlight.controlLabel')}
        >
          {highlightOptions.map((option) => {
            const isSelected = option.id === selected.id
            return (
              <PageHighlightOption
                key={option.id}
                type='button'
                aria-pressed={isSelected}
                data-selected={isSelected ? 'true' : undefined}
                onClick={() => choose(option.id)}
              >
                <HighlightSwatch
                  $styleCss={option.css}
                  data-empty={option.css === null ? 'true' : undefined}
                  aria-hidden='true'
                >
                  {option.css === null ? '—' : applicationIcons.status.recorded}
                </HighlightSwatch>
                <OptionName>{tp(`highlight.options.${option.id}.name`)}</OptionName>
              </PageHighlightOption>
            )
          })}
        </PageHighlightMenu>
      ) : null}
    </PageHighlightPicker>
  )
}

const PrototypeSwitcher: React.FC<{
  selected: HighlightOption
  onCycle: (delta: number) => void
}> = ({ selected, onCycle }) => {
  const { t: tp } = useTranslation('completionPrototype')
  const selectedIndex = highlightOptions.findIndex((option) => option.id === selected.id)
  return (
    <Switcher role='region' aria-label={tp('prototype.title')}>
      <SwitcherTitle>{tp('prototype.title')}</SwitcherTitle>
      <SwitcherControls>
        <SwitcherButton
          type='button'
          aria-label={tp('prototype.previous')}
          onClick={() => onCycle(-1)}
        >
          ←
        </SwitcherButton>
        <SwitcherCurrent>
          <HighlightSwatch
            $styleCss={selected.css}
            data-empty={selected.css === null ? 'true' : undefined}
            aria-hidden='true'
          >
            {selected.css === null ? '—' : applicationIcons.status.recorded}
          </HighlightSwatch>
          <SwitcherCurrentLabel>
            {tp(`highlight.options.${selected.id}.name`)}
          </SwitcherCurrentLabel>
        </SwitcherCurrent>
        <SwitcherButton
          type='button'
          aria-label={tp('prototype.next')}
          onClick={() => onCycle(1)}
        >
          →
        </SwitcherButton>
      </SwitcherControls>
      <SwitcherMeta>
        {tp('prototype.activeMeta', {
          index: selectedIndex + 1,
          total: highlightOptions.length,
        })}
      </SwitcherMeta>
      <SwitcherHint>{tp('prototype.keyboardHint')}</SwitcherHint>
    </Switcher>
  )
}

export const CompletionRecordsPrototypePage: React.FC = () => {
  const { t } = useTranslation()
  const { t: tp } = useTranslation('completionPrototype')
  const [initial] = useState(readInitialState)
  const [highlightId, setHighlightId] = useState(initial.highlightId)
  const [filterExpanded, setFilterExpanded] = useState(initial.filterExpanded)
  const [draft, setDraft] = useState(initial.initialExpression)
  const [lastValidRows, setLastValidRows] = useState<PrototypeCompletionMatrix['rows'] | null>(() => {
    const compiledInitial = compileExpression(initial.initialExpression)
    return compiledInitial.valid ? rowsMatching(prototypeMatrix.rows, compiledInitial.regex) : null
  })

  const compiled = useMemo(() => compileExpression(draft), [draft])
  const activeRows = useMemo(
    () => compiled.valid ? rowsMatching(prototypeMatrix.rows, compiled.regex) : lastValidRows,
    [compiled, lastValidRows],
  )
  const invalid = !compiled.valid
  const hasLastValid = lastValidRows !== null
  const totals = useMemo(
    () => activeRows === null ? null : totalsFor(activeRows, prototypeMatrix.labIds),
    [activeRows],
  )
  const canExport = !invalid && activeRows !== null && activeRows.length > 0
  const selectedHighlight = highlightOptions.find((option) => option.id === highlightId)
    ?? defaultHighlightOption

  const updateDraft = (next: string) => {
    setDraft(next)
    const nextCompiled = compileExpression(next)
    if (nextCompiled.valid) setLastValidRows(rowsMatching(prototypeMatrix.rows, nextCompiled.regex))
  }

  const selectHighlight = (nextId: string) => {
    if (!highlightOptions.some((option) => option.id === nextId)) return
    setHighlightId(nextId)
    replaceUrlParams({ highlight: nextId })
  }

  const cycleHighlight = (delta: number) => {
    selectHighlight(nextHighlightId(highlightId, delta))
  }

  const toggleFilter = () => {
    const next = !filterExpanded
    setFilterExpanded(next)
    replaceUrlParams({ filterOpen: next ? '1' : null })
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const target = event.target
      if (target instanceof HTMLElement
        && (target.tagName === 'INPUT'
          || target.tagName === 'TEXTAREA'
          || target.tagName === 'SELECT'
          || target.isContentEditable)) {
        return
      }
      event.preventDefault()
      const next = nextHighlightId(highlightId, event.key === 'ArrowRight' ? 1 : -1)
      setHighlightId(next)
      replaceUrlParams({ highlight: next })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [highlightId])

  const exportRows = () => {
    if (!canExport || activeRows === null) return
    downloadCompletionRecordsCsv({
      courseRunId: prototypeMatrix.courseRunId,
      labIds: prototypeMatrix.labIds,
      rows: activeRows.map(({ userId, cells }) => ({ studentId: userId, cells })),
    })
  }

  const onClear = () => updateDraft('')
  const onRestore = () => updateDraft(initial.deploymentDefault ?? '')
  const statusVisibleCount = activeRows?.length

  return (
    <PageRoot>
      <Register>
        <Metadata>{t('completion.courseRun')}: {prototypeMatrix.courseRunId}</Metadata>
        <HeaderRow>
          <HeaderText>
            <Heading>{t('completion.title')}</Heading>
            <Notice>{tp('summary.disclaimer')}</Notice>
          </HeaderText>
          <PageHighlightSelect selected={selectedHighlight} onSelect={selectHighlight} />
        </HeaderRow>
        <DoubleRule />
        <Summary>
          {totals !== null ? (
            <Totals role='group' aria-label={t('completion.totals')}>
              <div role='group' aria-label={tp('summary.total', { label: tp('summary.users'), count: totals.users })}>
                <dt>{tp('summary.users')}</dt><dd>{totals.users}</dd>
              </div>
              <div role='group' aria-label={tp('summary.total', { label: t('completion.observedLabs'), count: totals.observedLabs })}>
                <dt>{t('completion.observedLabs')}</dt><dd>{totals.observedLabs}</dd>
              </div>
              <div role='group' aria-label={tp('summary.total', { label: t('completion.records'), count: totals.records })}>
                <dt>{t('completion.records')}</dt><dd>{totals.records}</dd>
              </div>
            </Totals>
          ) : null}
          <ExportButton
            aria-label={t('completion.exportCsv')}
            disabled={!canExport}
            icon={applicationIcons.action.download}
            intent={Intent.NONE}
            onClick={exportRows}
            text={t('completion.exportCsv')}
          />
        </Summary>
        <CollapsibleFilterPanel
          expanded={filterExpanded}
          onToggle={toggleFilter}
          value={draft}
          defaultExpression={initial.deploymentDefault}
          invalid={invalid}
          hasLastValid={hasLastValid}
          visibleCount={statusVisibleCount}
          totalCount={prototypeMatrix.rows.length}
          onChange={updateDraft}
          onClear={onClear}
          onRestore={onRestore}
        />
        {invalid && !hasLastValid ? (
          <InvalidPlaceholder role='status'>{tp('filter.invalidPlaceholder')}</InvalidPlaceholder>
        ) : activeRows === null ? null : activeRows.length === 0 ? (
          <EmptyResult>{invalid ? tp('filter.lastValidEmpty') : tp('filter.noMatches')}</EmptyResult>
        ) : (
          <>
            {selectedHighlight.css !== null ? (
              <Legend>
                <HighlightSwatch $styleCss={selectedHighlight.css} aria-hidden='true'>
                  {applicationIcons.status.recorded}
                </HighlightSwatch>
                <span>{tp('highlight.legend')}</span>
              </Legend>
            ) : null}
            <MatrixTable
              rows={activeRows}
              labIds={prototypeMatrix.labIds}
              styleDef={selectedHighlight}
            />
          </>
        )}
      </Register>
      <PrototypeSwitcher
        selected={selectedHighlight}
        onCycle={cycleHighlight}
      />
    </PageRoot>
  )
}
