import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CombinedGraphQLErrors } from '@apollo/client'
import { Button, Icon, Intent, Tooltip } from '@blueprintjs/core'
import { IconNames } from '@blueprintjs/icons'
import type { SerializedStyles } from '@emotion/react'
import styled from '@emotion/styled'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { applicationIcons, NotFound } from 'ui'
import { useCompletionBoardQuery } from './data'
import { mapCompletionBoard } from './map'
import type { CompletionRecordsMatrix } from './domain'
import type { CompletionRouteParams } from './routes'
import { downloadCompletionRecordsCsv } from './export'
import { compileExpression, displayedTotals, rowsMatching } from './filter'
import {
  DEFAULT_HIGHLIGHT_OPTION,
  DEFAULT_HIGHLIGHT_ID,
  HIGHLIGHT_OPTIONS,
  earliestCellKeys,
  type HighlightOption,
} from './highlight'
import { readDefaultUserIdFilter } from './runtimeConfig'

const NOT_FOUND_CODES = new Set([
  'COMPLETION_NOT_CONFIGURED',
  'INVALID_COURSE_RUN_ID',
])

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

const graphqlErrorCode = (error: unknown): string | undefined => {
  if (!CombinedGraphQLErrors.is(error)) {
    return undefined
  }
  for (const graphQLError of error.errors) {
    const code = graphQLError.extensions?.code
    if (typeof code === 'string') {
      return code
    }
  }
  return undefined
}

const isNotFoundError = (error: unknown): boolean => {
  const code = graphqlErrorCode(error)
  return code !== undefined && NOT_FOUND_CODES.has(code)
}

const formatCompletionTime = (value: string, language: string): string =>
  new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(new Date(value))

const monoFont = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

const renderInlineCode = (text: string): React.ReactNode[] =>
  text.split('`').map((part, index) =>
    index % 2 === 1
      ? <code key={index}>{part}</code>
      : <React.Fragment key={index}>{part}</React.Fragment>,
  )

const exampleValues = {
  search: '2026',
  idA: '2026-ada',
  idB: 'ext-18002026',
  anchored: '^2026',
}

const FILTER_INPUT_ID = 'completion-user-filter'
const FILTER_LABEL_ID = 'completion-user-filter-label'
const FILTER_HELP_ID = 'completion-user-filter-help'
const FILTER_STATUS_ID = 'completion-user-filter-status'
const FILTER_ERROR_ID = 'completion-user-filter-error'
const FILTER_BODY_ID = 'completion-user-filter-body'
const HIGHLIGHT_LIST_ID = 'completion-highlight-options'
const HIGHLIGHT_CONTROL_LABEL_ID = 'completion-highlight-label'
const HIGHLIGHT_TRIGGER_TEXT_ID = 'completion-highlight-trigger-label'

const Register = styled.section`
  box-sizing: border-box;
  color: var(--completion-text);
  margin: 0 auto;
  max-width: 1100px;
  padding: 40px clamp(16px, 4vw, 48px) 56px;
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
  margin: 0 0 26px;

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
    width: 100%;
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
    border-color: var(--completion-error);
    color: var(--completion-error);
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
    background: var(--completion-error-bg);
    border-color: var(--completion-error);
    color: var(--completion-error);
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
  position: relative;
`

const RegexIcon = styled(Icon)`
  color: var(--completion-muted);
  left: 10px;
  pointer-events: none;
  position: absolute;
  top: 11px;
`

const RegexInput = styled.div`
  background: var(--completion-surface);
  border: 1px solid var(--completion-border);
  border-radius: 3px;
  box-sizing: border-box;
  color: var(--completion-text);
  cursor: text;
  font-family: ${monoFont};
  font-size: 0.875rem;
  line-height: 1.45;
  min-height: 44px;
  overflow-wrap: anywhere;
  padding: 10px 12px 10px 32px;
  position: relative;
  white-space: pre-wrap;
  width: 100%;

  &:focus {
    outline: 2px solid var(--completion-accent);
    outline-offset: 2px;
  }

  &[aria-invalid='true'] {
    border-color: var(--completion-error);
    box-shadow: inset 0 0 0 1px var(--completion-error);
  }

  &[data-empty='true']::before {
    color: var(--completion-muted);
    content: attr(data-placeholder);
    left: 32px;
    pointer-events: none;
    position: absolute;
    top: 10px;
    white-space: nowrap;
  }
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
    overflow-wrap: anywhere;
    padding: 0;
    white-space: pre-wrap;
  }
`

const FilterPanelError = styled.p`
  background: var(--completion-error-bg);
  border-left: 3px solid var(--completion-error);
  color: var(--completion-error);
  font-size: 0.8125rem;
  line-height: 1.45;
  margin: 10px 0 0;
  padding: 8px 10px;
`

const FilterExpressionEditor: React.FC<{
  value: string
  invalid: boolean
  describedBy: string | undefined
  onChange: (value: string) => void
}> = ({ value, invalid, describedBy, onChange }) => {
  const { t } = useTranslation()
  const editorRef = useRef<HTMLDivElement>(null)
  const placeholder = t('completion.filter.placeholder')

  useLayoutEffect(() => {
    const editor = editorRef.current
    if (editor !== null && editor.textContent !== value) {
      editor.textContent = value
    }
  }, [value])

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const editor = editorRef.current
    if (editor === null) return
    const clipboard = event.clipboardData
    if (!clipboard) return
    const pasted = clipboard.getData('text/plain')
    if (pasted === '') return
    const selection = editor.ownerDocument.getSelection()
    if (!selection || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) {
      return
    }
    event.preventDefault()
    const replacement = editor.ownerDocument.createTextNode(pasted)
    range.deleteContents()
    range.insertNode(replacement)
    const caret = editor.ownerDocument.createRange()
    caret.setStart(replacement, pasted.length)
    caret.collapse(true)
    selection.removeAllRanges()
    selection.addRange(caret)
    onChange(editor.textContent ?? '')
  }

  return (
    <RegexInput
      ref={editorRef}
      id={FILTER_INPUT_ID}
      role="textbox"
      aria-multiline="true"
      aria-labelledby={FILTER_LABEL_ID}
      aria-placeholder={placeholder}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      contentEditable="plaintext-only"
      data-empty={value === '' ? 'true' : undefined}
      data-placeholder={placeholder}
      spellCheck={false}
      suppressContentEditableWarning
      tabIndex={0}
      onInput={(event) => onChange(event.currentTarget.textContent ?? '')}
      onPaste={handlePaste}
    />
  )
}

const EmptyResult = styled.p`
  border: 1px solid var(--completion-border);
  color: var(--completion-muted);
  line-height: 1.5;
  margin: 0;
  padding: 18px;
  text-align: center;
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

const HighlightSwatch = styled.span<{ $styleCss: SerializedStyles | null }>`
  align-items: center;
  background: var(--completion-recorded);
  border: 1px solid var(--completion-border);
  box-sizing: border-box;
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

const PageHighlightPicker = styled.div`
  align-items: center;
  display: flex;
  flex: 0 0 auto;
  gap: 8px;
  max-width: 100%;
  min-width: 0;
  position: relative;

  @media (max-width: 860px) {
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
    border-color: var(--completion-highlight-ink);
  }
`

const OptionName = styled.span`
  font-size: 0.8125rem;
  font-weight: 600;
`

const CollapsibleFilterPanel: React.FC<{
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
}> = ({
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
  const { t } = useTranslation()
  const status = invalid || visibleCount === undefined
    ? undefined
    : t('completion.filter.showing', { visible: visibleCount, total: totalCount })
  const error = !invalid
    ? undefined
    : hasLastValid
      ? t('completion.filter.invalid')
      : t('completion.filter.invalidInitial')
  const badge = invalid ? t('completion.filter.invalidBadge') : status
  const activeValue = value === '' ? t('completion.filter.allUsers') : value
  const exampleText = renderInlineCode(
    t('completion.filter.example', exampleValues),
  )
  const defaultNote = defaultExpression === undefined || defaultExpression === ''
    ? t('completion.filter.noDefault')
    : (
      <>
        {t('completion.filter.defaultLabel')}
        <code>{defaultExpression}</code>
      </>
    )
  const describedBy = [FILTER_HELP_ID, badge ? FILTER_STATUS_ID : null, error ? FILTER_ERROR_ID : null]
    .filter(Boolean)
    .join(' ') || undefined

  return (
    <FilterPanel aria-label={t('completion.filter.panelTitle')}>
      <FilterPanelHeader>
        <FilterPanelHeading>
          <FilterPanelTitle>{t('completion.filter.panelTitle')}</FilterPanelTitle>
          <FilterChip
            data-invalid={invalid ? 'true' : undefined}
            aria-label={t('completion.filter.activeAria', { value: activeValue })}
          >
            <code>{activeValue}</code>
          </FilterChip>
        </FilterPanelHeading>
        <FilterPanelHeaderRight>
          {badge ? (
            <StatusBadge
              id={FILTER_STATUS_ID}
              data-invalid={invalid ? 'true' : undefined}
            >
              {badge}
            </StatusBadge>
          ) : null}
          <Button
            variant="minimal"
            icon={expanded ? IconNames.CHEVRON_UP : IconNames.CHEVRON_DOWN}
            aria-expanded={expanded}
            aria-controls={FILTER_BODY_ID}
            text={expanded ? t('completion.filter.hide') : t('completion.filter.show')}
            onClick={onToggle}
          />
        </FilterPanelHeaderRight>
      </FilterPanelHeader>
      <FilterPanelBody id={FILTER_BODY_ID} hidden={!expanded}>
        <FieldLabel id={FILTER_LABEL_ID}>{t('completion.filter.label')}</FieldLabel>
        <FilterPanelRow>
          <RegexField>
            <RegexIcon icon={IconNames.FILTER} aria-hidden="true" />
            <FilterExpressionEditor
              value={value}
              invalid={invalid}
              describedBy={describedBy}
              onChange={onChange}
            />
          </RegexField>
          <ButtonRow role="group" aria-label={t('completion.filter.actionsLabel')}>
            <Button
              variant="outlined"
              text={t('completion.filter.clear')}
              disabled={value === ''}
              onClick={onClear}
            />
            <Button
              variant="outlined"
              text={t('completion.filter.restoreDefault')}
              disabled={value === (defaultExpression ?? '')}
              onClick={onRestore}
            />
          </ButtonRow>
        </FilterPanelRow>
        <HelperText id={FILTER_HELP_ID}>{exampleText}</HelperText>
        <FieldMeta>
          <DefaultNote>{defaultNote}</DefaultNote>
        </FieldMeta>
        {error ? (
          <FilterPanelError id={FILTER_ERROR_ID} role="alert">
            {error}
          </FilterPanelError>
        ) : null}
      </FilterPanelBody>
    </FilterPanel>
  )
}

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
  & :where(th, td) { border: 1px solid var(--completion-border); box-sizing: border-box; overflow-wrap: anywhere; padding: 11px 14px; text-align: center; }
  thead th { background: var(--completion-header); font-weight: 600; }
  tbody th { background: var(--completion-row); font-weight: 500; text-align: left; }
  th:first-of-type { left: 0; position: sticky; z-index: 1; }
  thead th:first-of-type { z-index: 2; }
  & :where(td) { background: var(--completion-surface); }
  td[data-recorded='true']:not([data-earliest='true']) { background: var(--completion-recorded); color: var(--completion-recorded-text); font-weight: 700; }
`

const EarliestCell = styled.td<{ $styleCss: SerializedStyles }>`
  background: var(--completion-recorded);
  color: var(--completion-recorded-text);
  font-weight: 700;
  position: relative;
  ${({ $styleCss }) => $styleCss}
`

const MatrixTable: React.FC<{
  matrix: CompletionRecordsMatrix
  highlight: HighlightOption
}> = ({ matrix, highlight }) => {
  const { t, i18n } = useTranslation()
  const earliest = useMemo(
    () => highlight.css === null
      ? new Set<string>()
      : earliestCellKeys(matrix.rows, matrix.labIds),
    [matrix.rows, matrix.labIds, highlight.css],
  )
  return (
    <MatrixScroller role="region" aria-label={t('completion.matrix')} tabIndex={0}>
      <Matrix>
        <colgroup>
          <col />
          {matrix.labIds.map((labId) => <col key={labId} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{t('completion.student')}</th>
            {matrix.labIds.map((labId) => (
              <th key={labId} scope="col">
                {labId}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.rows.map((row) => (
            <tr key={row.studentId}>
              <th scope="row">{row.studentId}</th>
              {row.cells.map((cell, index) => {
                const labId = matrix.labIds[index]
                if (cell.state !== 'recorded') {
                  return (
                    <td key={labId}>
                      <span aria-hidden="true">{applicationIcons.status.notRecorded}</span>
                      <span style={visuallyHidden}>{t('completion.cellNotRecorded')}</span>
                    </td>
                  )
                }
                const isEarliest = highlight.css !== null
                  && earliest.has(`${row.studentId}\u0000${labId}`)
                const cellContent = (
                  <Tooltip
                    content={t('completion.completionTime', {
                      time: formatCompletionTime(cell.completedAt, i18n.language),
                    })}
                  >
                    <span
                      tabIndex={0}
                      aria-label={isEarliest
                        ? t('completion.highlight.earliestAria', {
                          label: t('completion.cellRecorded'),
                        })
                        : t('completion.cellRecorded')}
                    >
                      {applicationIcons.status.recorded}
                    </span>
                  </Tooltip>
                )
                if (isEarliest && highlight.css !== null) {
                  return (
                    <EarliestCell
                      key={labId}
                      $styleCss={highlight.css}
                      data-recorded="true"
                      data-earliest="true"
                    >
                      {cellContent}
                    </EarliestCell>
                  )
                }
                return (
                  <td key={labId} data-recorded="true">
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

const HighlightSelect: React.FC<{
  selected: HighlightOption
  onSelect: (id: string) => void
}> = ({ selected, onSelect }) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [menuPlacement, setMenuPlacement] = useState<'above' | 'below'>('below')
  const [menuMaxHeight, setMenuMaxHeight] = useState<number | undefined>(undefined)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    if (!open) {
      setMenuPlacement('below')
      setMenuMaxHeight(undefined)
      return
    }
    const updateMenuLayout = () => {
      const container = containerRef.current
      if (!container) return
      const rect = container.getBoundingClientRect()
      const spaceBelow = window.innerHeight - (rect.bottom + 6) - 8
      const spaceAbove = rect.top - 6 - 8
      const cap = window.innerWidth <= 560
        ? Math.min(360, window.innerHeight * 0.42)
        : Math.min(560, window.innerHeight * 0.68)
      const placeAbove = spaceBelow < 160 && spaceAbove > spaceBelow
      const available = placeAbove ? spaceAbove : spaceBelow
      setMenuPlacement(placeAbove ? 'above' : 'below')
      setMenuMaxHeight(Math.max(0, Math.floor(Math.min(available, cap))))
    }
    updateMenuLayout()
    window.addEventListener('resize', updateMenuLayout)
    return () => window.removeEventListener('resize', updateMenuLayout)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onOutside = (event: Event) => {
      if (containerRef.current?.contains(event.target as Node)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onOutside)
    document.addEventListener('click', onOutside)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('click', onOutside)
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
        {t('completion.highlight.controlLabel')}
      </HighlightControlLabel>
      <HighlightTrigger
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={HIGHLIGHT_LIST_ID}
        aria-labelledby={`${HIGHLIGHT_CONTROL_LABEL_ID} ${HIGHLIGHT_TRIGGER_TEXT_ID}`}
        onClick={() => setOpen((value) => !value)}
      >
        <HighlightSwatch
          $styleCss={selected.css}
          data-empty={selected.css === null ? 'true' : undefined}
          aria-hidden="true"
        >
          {selected.css === null ? '—' : applicationIcons.status.recorded}
        </HighlightSwatch>
        <HighlightTriggerLabel id={HIGHLIGHT_TRIGGER_TEXT_ID}>
          {t(`completion.highlight.options.${selected.id}.name`)}
        </HighlightTriggerLabel>
        <HighlightTriggerCaret aria-hidden="true">{open ? '▴' : '▾'}</HighlightTriggerCaret>
      </HighlightTrigger>
      {open ? (
        <PageHighlightMenu
          id={HIGHLIGHT_LIST_ID}
          role="dialog"
          aria-label={t('completion.highlight.controlLabel')}
          style={{
            maxHeight: menuMaxHeight,
            ...(menuPlacement === 'above'
              ? { top: 'auto', bottom: 'calc(100% + 6px)' }
              : { top: 'calc(100% + 6px)', bottom: 'auto' }),
          }}
        >
          {HIGHLIGHT_OPTIONS.map((option) => {
            const isSelected = option.id === selected.id
            return (
              <PageHighlightOption
                key={option.id}
                type="button"
                aria-label={t(`completion.highlight.options.${option.id}.name`)}
                aria-pressed={isSelected}
                data-selected={isSelected ? 'true' : undefined}
                onClick={() => choose(option.id)}
              >
                <HighlightSwatch
                  $styleCss={option.css}
                  data-empty={option.css === null ? 'true' : undefined}
                  aria-hidden="true"
                >
                  {option.css === null ? '—' : applicationIcons.status.recorded}
                </HighlightSwatch>
                <OptionName>{t(`completion.highlight.options.${option.id}.name`)}</OptionName>
              </PageHighlightOption>
            )
          })}
        </PageHighlightMenu>
      ) : null}
    </PageHighlightPicker>
  )
}

const CompletionRecordsLayout: React.FC<{
  courseRunId: string
  matrix?: CompletionRecordsMatrix
  canExport?: boolean
  onExport?: () => void
  highlight: HighlightOption
  onHighlightChange: (id: string) => void
  children?: React.ReactNode
}> = ({
  courseRunId,
  matrix,
  canExport = false,
  onExport,
  highlight,
  onHighlightChange,
  children,
}) => {
  const { t } = useTranslation()
  const totals = matrix ? displayedTotals(matrix) : undefined
  return (
    <Register>
      <Metadata>
        {t('completion.courseRun')}: {courseRunId}
      </Metadata>
      <HeaderRow>
        <HeaderText>
          <Heading>{t('completion.title')}</Heading>
          <Notice>{t('completion.disclaimer')}</Notice>
        </HeaderText>
        <HighlightSelect selected={highlight} onSelect={onHighlightChange} />
      </HeaderRow>
      <DoubleRule />
      <Summary>
        {matrix && totals ? (
          <Totals role="group" aria-label={t('completion.totals')}>
            <div role="group" aria-label={t('completion.total', { label: t('completion.students'), count: totals.users })}>
              <dt>{t('completion.students')}</dt><dd>{totals.users}</dd>
            </div>
            <div role="group" aria-label={t('completion.total', { label: t('completion.observedLabs'), count: totals.observedLabs })}>
              <dt>{t('completion.observedLabs')}</dt><dd>{totals.observedLabs}</dd>
            </div>
            <div role="group" aria-label={t('completion.total', { label: t('completion.records'), count: totals.records })}>
              <dt>{t('completion.records')}</dt><dd>{totals.records}</dd>
            </div>
          </Totals>
        ) : null}
        <ExportButton
          aria-label={t('completion.exportCsv')}
          disabled={!canExport}
          icon={applicationIcons.action.download}
          intent={Intent.NONE}
          onClick={onExport}
          text={t('completion.exportCsv')}
        />
      </Summary>
      {children}
    </Register>
  )
}

const ErrorWithRetry: React.FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const { t } = useTranslation()
  return (
    <div>
      <p>{t('completion.error')}</p>
      <button type="button" onClick={onRetry}>
        {t('completion.retry')}
      </button>
    </div>
  )
}

export const CompletionRecordsPage: React.FC = () => {
  const { t } = useTranslation()
  const { courseRunId } = useParams<CompletionRouteParams>()
  const { data, loading, error, refetch } = useCompletionBoardQuery(courseRunId)
  const displayCourseRunId = courseRunId ?? t('completion.currentCourseRun') ?? ''
  const onRetry = () => {
    void refetch()
  }
  const canExport = !loading && !error
  const [runtimeDefault] = useState(readDefaultUserIdFilter)
  const initialExpression = runtimeDefault ?? ''
  const initialValid = compileExpression(initialExpression).valid
  const boardRunId = data?.completionBoard.courseRunId
  const [filterRunId, setFilterRunId] = useState<string | null>(null)
  const [draft, setDraft] = useState(initialExpression)
  const [lastValidExpression, setLastValidExpression] = useState<string | null>(() =>
    initialValid ? initialExpression : null,
  )
  const [frozenValidMatrix, setFrozenValidMatrix] = useState<CompletionRecordsMatrix | null>(null)
  const [filterExpanded, setFilterExpanded] = useState(() => !initialValid)
  const [highlightId, setHighlightId] = useState(DEFAULT_HIGHLIGHT_ID)

  useEffect(() => {
    if (boardRunId === undefined || boardRunId === '' || filterRunId === boardRunId) return
    setFilterRunId(boardRunId)
    setDraft(initialExpression)
    setLastValidExpression(initialValid ? initialExpression : null)
    setFrozenValidMatrix(null)
    setFilterExpanded(!initialValid)
  }, [boardRunId, filterRunId, initialExpression, initialValid])

  const runChanged = boardRunId !== undefined && filterRunId !== boardRunId
  const activeDraft = runChanged ? initialExpression : draft
  const activeLastValidExpression = runChanged
    ? (initialValid ? initialExpression : null)
    : lastValidExpression
  const activeFrozenValidMatrix = runChanged ? null : frozenValidMatrix
  const activeFilterExpanded = runChanged ? !initialValid : filterExpanded
  const compiled = compileExpression(activeDraft)
  const invalid = !compiled.valid
  const selectedHighlight = HIGHLIGHT_OPTIONS.find((option) => option.id === highlightId)
    ?? DEFAULT_HIGHLIGHT_OPTION

  if (error !== undefined && isNotFoundError(error)) {
    return <NotFound />
  }

  if (loading && !data) {
    return (
      <CompletionRecordsLayout
        courseRunId={displayCourseRunId}
        canExport={false}
        highlight={selectedHighlight}
        onHighlightChange={setHighlightId}
      >
        <div role="status" aria-busy="true" aria-label={t('completion.loading')}>
          {t('completion.loading')}
        </div>
      </CompletionRecordsLayout>
    )
  }

  if (error && !data) {
    return (
      <CompletionRecordsLayout
        courseRunId={displayCourseRunId}
        canExport={false}
        highlight={selectedHighlight}
        onHighlightChange={setHighlightId}
      >
        <ErrorWithRetry onRetry={onRetry} />
      </CompletionRecordsLayout>
    )
  }

  if (!data) {
    return null
  }

  const mapped = mapCompletionBoard(data)
  if (!mapped.ok) {
    return (
      <CompletionRecordsLayout
        courseRunId={displayCourseRunId}
        canExport={false}
        highlight={selectedHighlight}
        onHighlightChange={setHighlightId}
      >
        <ErrorWithRetry onRetry={onRetry} />
      </CompletionRecordsLayout>
    )
  }

  const { matrix } = mapped
  const lastCompiled = activeLastValidExpression === null
    ? null
    : compileExpression(activeLastValidExpression)
  const liveValidRows = lastCompiled?.valid
    ? rowsMatching(matrix.rows, lastCompiled.regex)
    : null
  const liveValidMatrix = liveValidRows === null
    ? undefined
    : {
      courseRunId: matrix.courseRunId,
      labIds: matrix.labIds,
      rows: liveValidRows,
    }
  const displayedMatrix = invalid
    ? (activeFrozenValidMatrix ?? undefined)
    : liveValidMatrix
  const displayedRows = displayedMatrix?.rows ?? null
  const updateDraft = (next: string) => {
    if (boardRunId !== undefined) setFilterRunId(boardRunId)
    const nextCompiled = compileExpression(next)
    setDraft(next)
    if (nextCompiled.valid) {
      setLastValidExpression(next)
      setFrozenValidMatrix(null)
      return
    }
    if (compiled.valid && activeFrozenValidMatrix === null && liveValidMatrix !== undefined) {
      setFrozenValidMatrix(liveValidMatrix)
    }
  }
  const exportEnabled = canExport && !invalid
    && displayedMatrix !== undefined && displayedRows !== null && displayedRows.length > 0
  const onExport = exportEnabled && displayedMatrix !== undefined
    ? () => downloadCompletionRecordsCsv(displayedMatrix)
    : undefined
  const rawEmpty = matrix.rows.length === 0
  const emptyMessage = rawEmpty
    ? t('completion.empty', { courseRunId: matrix.courseRunId })
    : invalid
      ? t('completion.filter.lastValidEmpty')
      : t('completion.filter.noMatches')
  return (
    <CompletionRecordsLayout
      courseRunId={matrix.courseRunId}
      matrix={displayedMatrix}
      canExport={exportEnabled}
      onExport={onExport}
      highlight={selectedHighlight}
      onHighlightChange={setHighlightId}
    >
      <CollapsibleFilterPanel
        expanded={activeFilterExpanded}
        onToggle={() => {
          if (boardRunId !== undefined) setFilterRunId(boardRunId)
          setFilterExpanded(!activeFilterExpanded)
        }}
        value={activeDraft}
        defaultExpression={runtimeDefault}
        invalid={invalid}
        hasLastValid={activeLastValidExpression !== null}
        visibleCount={invalid || displayedRows === null ? undefined : displayedRows.length}
        totalCount={matrix.rows.length}
        onChange={updateDraft}
        onClear={() => updateDraft('')}
        onRestore={() => updateDraft(runtimeDefault ?? '')}
      />
      {loading ? (
        <div
          role="status"
          aria-live="polite"
          aria-label={t('completion.refreshing')}
        >
          {t('completion.refreshing')}
        </div>
      ) : null}
      {error ? (
        <div role="alert">
          <p>{t('completion.stale')}</p>
          <button type="button" onClick={onRetry}>
            {t('completion.retry')}
          </button>
        </div>
      ) : null}
      {displayedMatrix === undefined ? null : displayedRows !== null && displayedRows.length === 0 ? (
        <EmptyResult>{emptyMessage}</EmptyResult>
      ) : displayedMatrix !== undefined ? (
        <>
          {selectedHighlight.css !== null ? (
            <Legend>
              <HighlightSwatch $styleCss={selectedHighlight.css} aria-hidden="true">
                {applicationIcons.status.recorded}
              </HighlightSwatch>
              <span>{t('completion.highlight.legend')}</span>
            </Legend>
          ) : null}
          <MatrixTable matrix={displayedMatrix} highlight={selectedHighlight} />
        </>
      ) : null}
    </CompletionRecordsLayout>
  )
}
