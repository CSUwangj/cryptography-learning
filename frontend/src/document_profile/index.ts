import Markdoc, { type Config, type Location, type RenderableTreeNode, type Token } from '@markdoc/markdoc'
import { IconNames } from '@blueprintjs/icons'
import katex from 'katex'

type DocumentIssue = {
  message: string
  kind: string
  location?: Location
}

type DocumentResult =
  | { ok: true, document: RenderableTreeNode }
  | { ok: false, issues: DocumentIssue[] }

type ReferenceContext = { kind: 'lab' } | { kind: 'lesson', lessonId?: string }

const mailtoRecipient = /[^\s<>()[\]"@?,;:]+@[^\s<>()[\]"'@?,;:]+/.source
const bareMailto = new RegExp(String.raw`^${mailtoRecipient}(?:,${mailtoRecipient})*(?:\?[^\s<>"]+)?`)

const trimMailtoBoundary = (value: string): string => {
  let depth = 0
  let end = 0
  for (; end < value.length; end += 1) {
    const character = value[end]
    if (character === '(' || character === '[') depth += 1
    if (character === ')' || character === ']') {
      // Punctuation before the prose delimiter still belongs to the query.
      if (depth === 0) return value.slice(0, end)
      depth -= 1
    }
  }
  return value.replace(/[.,;:']+$/, '')
}

const createTokenizer = (context: ReferenceContext['kind']) => {
  const tokenizer = new Markdoc.Tokenizer({ html: true, linkify: true })
  // shortcut: uses Markdoc's internal parser, replace when it exposes rule configuration.
  const parser = tokenizer['parser']
  parser.enable(['code', 'lheading'])
  const validateLink = parser.validateLink.bind(parser)
  // Admit SVG image data to parsing so the profile can enforce each context's policy.
  parser.validateLink = (url: string) => validateLink(url) || /^data:image\/svg\+xml(?:;[^,]*)?,/i.test(url)
  parser.linkify
    .set({ fuzzyEmail: false, fuzzyLink: false, fuzzyIP: false })
    .add('ftp:', null)
    .add('//', null)
  if (context === 'lesson') {
    parser.linkify.add('http:', null).add('mailto:', null)
  } else {
    // The default mailto rule stops before additional recipients and query fields.
    parser.linkify.add('mailto:', {
      validate: (text: string, offset: number) => {
        const match = bareMailto.exec(text.slice(offset))
        return match ? trimMailtoBoundary(match[0]).length : 0
      },
    })
  }
  return tokenizer
}

const labTokenizer = createTokenizer('lab')
const lessonTokenizer = createTokenizer('lesson')

const config = {
  tags: {
    callout: {
      render: 'Callout',
      inline: false,
      attributes: {
        title: { type: String, required: true, matches: /\S/ },
        intent: { type: String, matches: ['none', 'primary', 'success', 'warning', 'danger'], default: 'none' },
        icon: { type: String, matches: Object.values(IconNames) },
      },
    },
    math: {
      render: 'InlineMath',
      selfClosing: true,
      attributes: { tex: { type: String, required: true } },
    },
  },
  nodes: {
    link: { ...Markdoc.nodes.link, render: 'Link' },
    code: {
      ...Markdoc.nodes.code,
      transform: (node) => new Markdoc.Tag('InlineCode', {}, [node.attributes.content]),
    },
    fence: {
      ...Markdoc.nodes.fence,
      transform: ({ attributes: { content, language: fenceLanguage } }) => fenceLanguage === 'math'
        ? new Markdoc.Tag('DisplayMath', { tex: content })
        : new Markdoc.Tag('CodeBlock', { value: content.replace(/\n$/, ''), language: fenceLanguage }),
    },
  },
} satisfies Config

const imageDescription = (tokens: Token[]): string | undefined => {
  let description = ''
  for (const { type, content, children } of tokens) {
    if (/^(html_|tag(?:_|$)|annotation$|variable$|error$)/.test(type)) return
    if (type === 'text' && content?.includes('{%')) return
    if (children) {
      const nested = imageDescription(children)
      if (nested === undefined) return
      description += nested
    } else if (type === 'text' || type === 'code_inline') {
      description += content ?? ''
    } else if (type === 'softbreak' || type === 'hardbreak') {
      description += ' '
    }
  }
  return description
}

const staticTokens = (tokens: Token[]): Token[] => tokens.map((token) => {
  if (token.type === 'code_block') return { ...token, type: 'fence', info: '' }
  if (token.type === 'fence') {
    // Markdoc processes fence contents as tags by default.
    return {
      ...token,
      info: token.info?.trim().split(/\s+/, 1)[0],
      children: null,
      errors: token.info?.includes('{%')
        ? [{ id: 'fence-annotation', level: 'error', message: 'Fence annotations are not supported.' }]
        : token.errors,
    }
  }
  if (token.type === 'tag_open' && token.meta?.tag === 'math') {
    return {
      ...token,
      errors: [{ id: 'math-tag', level: 'error', message: 'Use a self-closing math tag.' }],
    }
  }
  if (token.type === 'image' && token.children) {
    // Markdoc renders the image label as a string and skips its inline tokens.
    const description = imageDescription(token.children)
    return description === undefined
      ? { ...token, errors: [{ id: 'image-description', level: 'error', message: 'Image descriptions cannot contain Markdoc tags or raw HTML.' }] }
      : { ...token, content: description }
  }
  return token.children ? { ...token, children: staticTokens(token.children) } : token
})

const formulaIssue = (tex: string, displayMode: boolean): string | undefined => {
  if (!tex.trim()) return 'Write a nonempty TeX formula.'
  try {
    katex.renderToString(tex, { displayMode, throwOnError: true })
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

const labHref = (value: string): string | undefined => {
  const url = value.trim()
  const colon = url.indexOf(':')
  const pathEnd = url.search(/[?#]/)
  if (url.startsWith('/') || colon === -1 || (pathEnd !== -1 && pathEnd < colon)) return url
  if (/^(https?|mailto|tel):/i.test(url)) return url
}

const lessonAsset = (url: string): string[] | undefined => {
  if (!url.startsWith('assets/') || /[?#]/.test(url)) return
  try {
    const segments = url.slice('assets/'.length).split('/').map(decodeURIComponent)
    if (segments.every((part) => part && part !== '.' && part !== '..' && !/[\\/]/.test(part))) return segments
  } catch {
    // A malformed URL escape cannot name a contained asset.
  }
}

export const compileDocument = (source: string, context: ReferenceContext = { kind: 'lab' }): DocumentResult => {
  const tokenizer = context.kind === 'lab' ? labTokenizer : lessonTokenizer
  const ast = Markdoc.parse(staticTokens(tokenizer.tokenize(source)))
  const issues: DocumentIssue[] = Markdoc.validate(ast, config).flatMap(({ type, location, error }) =>
    error.id === 'child-invalid' || error.id === 'node-undefined' || error.id === 'tag-undefined'
      ? []
      : [{ kind: type, location, message: error.message }],
  )

  if (ast.attributes.frontmatter !== undefined) {
    issues.push({ kind: 'document', message: 'Front matter is not supported.', location: { start: { line: 0 }, end: { line: 0 } } })
  }
  for (const node of ast.walk()) {
    const { type, tag, attributes, location, annotations } = node
    const report = (message: string, kind: string = tag ?? type) => issues.push({ message, kind, location })
    if (tag && !Object.prototype.hasOwnProperty.call(config.tags, tag)) {
      report(`Unsupported tag: '${tag}'.`)
      continue
    }
    if (type.startsWith('html_')) report('Raw HTML is not supported. Use code formatting to show literal HTML.')
    if (type === 'text') {
      if (typeof attributes.content !== 'string') report('Variables and functions are not supported.')
      else if (attributes.content.includes('{%')) report('Malformed Markdoc tag. Close the tag or wrap the example in code.')
    }
    if (type === 'link' || type === 'image') {
      const key = type === 'link' ? 'href' : 'src'
      const url = String(attributes[key])
      if (context.kind === 'lesson') {
        const asset = lessonAsset(url)
        if (asset) {
          if (context.lessonId !== undefined) {
            attributes[key] = `/learning-assets/${encodeURIComponent(context.lessonId)}/${asset.map(encodeURIComponent).join('/')}`
          }
        } else if (!url.startsWith('#') && !/^https:\/\/[^/\s]+(?:\/[^\s]*)?$/i.test(url)) {
          report(`Reference '${url}' must use HTTPS, a local fragment, or a contained assets/ path.`)
        }
      } else if (type === 'link') {
        attributes.href = labHref(url)
      }
    }
    const allowedAttributes = tag === 'math' ? config.tags.math.attributes : tag === 'callout' ? config.tags.callout.attributes : {}
    for (const { type: annotationType, name, value } of annotations) {
      if (annotationType !== 'attribute' || !Object.prototype.hasOwnProperty.call(allowedAttributes, name)) {
        report(`Unsupported annotation or attribute: '${name}'.`)
      } else if (typeof value !== 'string') {
        report(`Attribute '${name}' requires a literal string.`)
      }
    }
    const isMathFence = type === 'fence' && attributes.language === 'math'
    if (tag === 'math' || isMathFence) {
      const tex = tag === 'math' ? attributes.tex : attributes.content
      if (typeof tex === 'string') {
        const message = formulaIssue(tex, isMathFence)
        if (message) report(message, 'invalid-math')
      }
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, document: Markdoc.transform(ast, config) }
}
