import React, { useEffect, useMemo, useState } from 'react'
import Markdoc from '@markdoc/markdoc'
import SyntaxHighlighter from 'react-syntax-highlighter'
import { atomOneDark, atomOneLight } from 'react-syntax-highlighter/dist/esm/styles/hljs'
import TeX from '@matejmazur/react-katex'
import 'katex/dist/katex.min.css'
import styled from '@emotion/styled'
import { compileDocument } from '../../document_profile'
import { Callout } from './Callout'

type CodeBlockProps = {
  value: string
  language?: string
}

export const CodeBlock: React.FC<CodeBlockProps> = ({ value, language }) => {
  const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.body.classList.contains('bp6-dark'))
  useEffect(() => {
    const body = document.body
    const update = () => setDark(body.classList.contains('bp6-dark'))
    const observer = new MutationObserver(update)
    observer.observe(body, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  return <><SyntaxHighlighter language={language} style={dark ? atomOneDark : atomOneLight} customStyle={{ background: 'var(--app-surface)', color: 'var(--app-text)' }}>
    {value}
  </SyntaxHighlighter></>
}

const Code = styled.code`
  display: inline-block;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  vertical-align: bottom;
  white-space: pre;
`

const MarkdownRoot = styled.div`
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;

  > * {
    max-width: 100%;
  }

  pre {
    box-sizing: border-box;
    max-width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
    white-space: pre;
  }

  table {
    box-sizing: border-box;
    display: block;
    max-width: 100%;
    min-width: 100%;
    overflow-x: auto;
  }

  th,
  td {
    white-space: nowrap;
  }

  img {
    height: auto;
    max-width: 100%;
  }

  .katex-display {
    max-width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
  }
`

const InlineMath = styled.span`
  box-sizing: border-box;
  display: inline-block;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  /* KaTeX glyphs can extend past the measured line box. */
  padding-block-end: 0.2em;
  padding-inline-end: 0.25em;
  vertical-align: middle;
`

const InlineCode: React.FC<React.PropsWithChildren> = ({ children }) => {
  return <Code>{children}</Code>
}

const InlineFormula = ({ tex }: { tex: string }) =>
  <InlineMath data-markdown-inline-math><TeX>{tex}</TeX></InlineMath>

const DisplayMath = ({ tex }: { tex: string }) => <TeX block>{tex}</TeX>

const Link: React.FC<React.PropsWithChildren<{ href?: string }>> = ({ href, children }) =>
  href?.startsWith('https://')
    ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : <a href={href}>{children}</a>

const components = { InlineCode, CodeBlock, InlineMath: InlineFormula, DisplayMath, Callout, Link }

export const Markdown: React.FC<{ source: string, lessonId?: string, fallback?: React.ReactNode }> = ({
  source, lessonId, fallback = null,
}) => {
  const result = useMemo(() => compileDocument(source, lessonId === undefined
    ? { kind: 'lab' }
    : { kind: 'lesson', lessonId }), [source, lessonId])
  return result.ok ? <MarkdownRoot data-markdown-root>
    {Markdoc.renderers.react(result.document, React, { components })}
  </MarkdownRoot> : fallback
}
