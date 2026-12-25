import { describe, expect, it } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { validateLessonMarkdown } from '../../lesson_runtime'
import { Markdown } from './Markdown'
import { validateLabMarkdown } from './validate'

describe('Lab Markdown validation', () => {
  it('keeps four-space-indented Markdoc examples literal in Lab and Lesson prose', () => {
    const code = '{% math tex="x^2" /%}\n{% include file="example.md" /%}\n<b>example</b>'
    const source = code.split('\n').map((line) => `    ${line}`).join('\n')
    expect(validateLabMarkdown(source)).toEqual({ ok: true, diagnostics: [] })
    expect(validateLessonMarkdown(source, 'texts.example')).toEqual([])
    for (const lessonId of [undefined, 'example']) {
      const view = render(<Markdown source={source} lessonId={lessonId} />)
      expect(view.container.querySelector('pre code')?.textContent).toBe(code)
      view.unmount()
    }
  })

  it('preserves both Setext heading levels in Lab and Lesson prose', () => {
    const source = 'Connections\n===========\n\nReference notes\n---------------'
    for (const lessonId of [undefined, 'example']) {
      const view = render(<Markdown source={source} lessonId={lessonId} />)
      expect(view.getByRole('heading', { name: 'Connections', level: 1 })).toBeVisible()
      expect(view.getByRole('heading', { name: 'Reference notes', level: 2 })).toBeVisible()
      view.unmount()
    }
  })

  it('reports an unsupported authored tag with its source location', () => {
    expect(validateLabMarkdown('# Lab\n\n{% include file="other.md" /%}', 'lab.md')).toMatchObject({
      ok: false,
      diagnostics: [{ message: expect.stringContaining('include'), span: { file: 'lab.md', line: 3 } }],
    })
  })

  it('renders only explicit formulas and keeps authored code literal', () => {
    const source = 'Old syntax stays visible: $x$ and :::.\n\nInline {% math tex="x^2" /%}.\n\n'
      + '```math\nx+y\n```\n\n'
      + '`{% math /%}`\n\n```text\n{% include file="example.md" /%}\n```'
    expect(validateLabMarkdown(source)).toEqual({ ok: true, diagnostics: [] })
    const { container } = render(<Markdown source={source} />)
    expect(container.textContent).toContain('Old syntax stays visible: $x$ and :::.')
    expect(container.querySelector('[data-markdown-inline-math] .katex')).not.toBeNull()
    expect(container.querySelector('.katex-display .katex')).not.toBeNull()
    expect(container.querySelector('p code')?.textContent).toBe('{% math /%}')
    expect(container.querySelector('pre code')?.textContent).toBe('{% include file="example.md" /%}')
  })

  it('keeps an authored callout collapsed until keyboard activation', async () => {
    const source = '{% callout title="Check the input" intent="warning" %}\n\nCheck the length.\n\n{% /callout %}'
    expect(validateLabMarkdown(source)).toEqual({ ok: true, diagnostics: [] })
    const view = render(<Markdown source={source} />)
    const button = view.getByRole('button', { name: 'Check the input', expanded: false })
    expect(view.queryByText('Check the length.')).toBeNull()
    const keyboard = userEvent.setup()
    await keyboard.tab()
    expect(button).toHaveFocus()
    await keyboard.keyboard('{Enter}')
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(view.getByText('Check the length.')).toBeVisible()
    await keyboard.keyboard(' ')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(view.queryByText('Check the length.')).toBeNull()
  })

  it('uses a large decorative Blueprint chevron in the single callout title button', async () => {
    const source = '{% callout title="Result saved" intent="success" %}\n\nYou can continue.\n\n{% /callout %}'
    expect(validateLabMarkdown(source)).toEqual({ ok: true, diagnostics: [] })
    const view = render(<Markdown source={source} />)
    const button = view.getByRole('button', { name: 'Result saved', expanded: false })
    expect(view.getAllByRole('button')).toEqual([button])
    expect(view.queryByRole('img')).toBeNull()
    const leading = view.container.querySelector('.bp6-callout > .bp6-icon')
    if (leading === null) throw new Error('Callout leading icon is missing')
    const leadingTick = leading.matches('[data-icon="tick"]') ? leading : leading.querySelector('[data-icon="tick"]')
    expect(leadingTick).not.toBeNull()
    expect(button.contains(leading)).toBe(false)

    const chevron = () => {
      const svg = button.querySelector(':scope > .bp6-icon svg')
      if (svg === null) throw new Error('Callout disclosure icon is not rendered')
      return svg
    }
    await waitFor(() => expect(chevron()).toHaveAttribute('data-icon', 'chevron-right'))
    expect(chevron()).toHaveAttribute('width', '20')
    expect(chevron()).toHaveAttribute('height', '20')
    expect(chevron().parentElement).toHaveAttribute('aria-hidden', 'true')

    const keyboard = userEvent.setup()
    await keyboard.click(button)
    expect(view.getByRole('button', { name: 'Result saved', expanded: true })).toBe(button)
    expect(view.getByText('You can continue.')).toBeVisible()
    await waitFor(() => expect(chevron()).toHaveAttribute('data-icon', 'chevron-down'))
    expect(chevron()).toHaveAttribute('width', '20')
    expect(view.queryByRole('img')).toBeNull()
    await keyboard.click(button)
    expect(view.queryByText('You can continue.')).toBeNull()
    await waitFor(() => expect(chevron()).toHaveAttribute('data-icon', 'chevron-right'))

    button.focus()
    await keyboard.keyboard('{Enter}')
    expect(button).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(chevron()).toHaveAttribute('data-icon', 'chevron-down'))
    await keyboard.keyboard(' ')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(chevron()).toHaveAttribute('data-icon', 'chevron-right'))
    const leadingIcon = view.container.querySelector('.bp6-callout > .bp6-icon')
    if (leadingIcon === null) throw new Error('Callout leading icon is missing')
    const leadingIconTick = leadingIcon.matches('[data-icon="tick"]') ? leadingIcon : leadingIcon.querySelector('[data-icon="tick"]')
    expect(leadingIconTick).not.toBeNull()
    expect(button.contains(leadingIcon)).toBe(false)
  })

  it('reports invalid TeX inside nested collapsed callouts at its document location', () => {
    const source = [
      '{% callout title="Outer" %}', '', '{% callout title="Inner" %}', '',
      String.raw`{% math tex="\\unknowncommand{x}" /%}`, '',
      '{% /callout %}', '', '{% /callout %}', '',
      '```math', String.raw`\frac{`, '```',
    ].join('\n')
    expect(validateLabMarkdown(source, 'lab.md')).toMatchObject({
      ok: false,
      diagnostics: [
        { code: 'lab.invalid-math', span: { file: 'lab.md', line: 5, column: 1 } },
        { code: 'lab.invalid-math', span: { file: 'lab.md', line: 11, column: 1 } },
      ],
    })
  })

  it('preserves the Lab link filter and browser-relative image targets', () => {
    const source = [
      '[HTTPS](https://example.test) [HTTP](http://example.test) [Mail](mailto:a@example.test) [Call](tel:123)',
      '[Fragment](#heading) [Root](/manual) [Relative][relative] [Protocol relative](//example.test/manual)',
      '[Filtered](ftp://example.test/manual)',
      '![Inline image](../image.png) ![Reference image][relative]',
      '', '[relative]: ../image.png', '',
      'Escaped &lt;b&gt; and literal `<b>`.',
    ].join('\n')
    expect(validateLabMarkdown(source)).toEqual({ ok: true, diagnostics: [] })
    const view = render(<Markdown source={source} />)
    for (const [name, href] of [
      ['HTTPS', 'https://example.test'], ['HTTP', 'http://example.test'], ['Mail', 'mailto:a@example.test'],
      ['Call', 'tel:123'], ['Fragment', '#heading'], ['Root', '/manual'], ['Relative', '../image.png'],
      ['Protocol relative', '//example.test/manual'],
    ]) {
      expect(view.getByRole('link', { name })).toHaveAttribute('href', href)
    }
    expect(view.getByText('Filtered')).not.toHaveAttribute('href')
    expect(view.getByRole('link', { name: 'HTTPS' })).toHaveAttribute('target', '_blank')
    for (const name of ['Inline image', 'Reference image']) {
      expect(view.getByRole('img', { name })).toHaveAttribute('src', '../image.png')
    }
  })

  it('keeps bare HTTP, HTTPS and mailto URLs clickable in Lab prose', () => {
    const http = 'http://example.test/notes'
    const https = 'https://example.test/guide'
    const mailto = 'mailto:editor@example.test'
    const mailtoWithSubject = 'mailto:help@example.test?subject=Course%20notes'
    const source = `Read ${http} and (${https}). Contact ${mailto} or (${mailtoWithSubject}).\n\n`
      + 'example.com, editor@example.com and ftp://example.test/stay-as-text.\n\n'
      + '`https://example.test/literal`'
    expect(validateLabMarkdown(source)).toEqual({ ok: true, diagnostics: [] })
    const view = render(<Markdown source={source} />)
    expect(view.getByRole('link', { name: mailto })).toHaveAttribute('href', mailto)
    expect(view.getByRole('link', { name: 'mailto:help@example.test?subject=Course notes' })).toHaveAttribute('href', mailtoWithSubject)
    expect(view.getAllByRole('link')).toHaveLength(4)
    expect(view.getByRole('link', { name: http })).toHaveAttribute('href', http)
    expect(view.getByRole('link', { name: https })).toHaveAttribute('href', https)
    expect(view.getByRole('link', { name: https })).toHaveAttribute('target', '_blank')
  })

  it.each([
    {
      target: 'mailto:teacher@example.test,assistant@example.test',
      before: 'Contact ',
      after: ', then see ',
    },
    {
      target: 'mailto:editor@example.test,assistant@example.test?subject=Course%20notes',
      before: 'Contact (',
      after: '), then see ',
    },
    {
      target: "mailto:editor@example.test,assistant@example.test?subject=Review%20(v2)&body=Editor's%20notes",
      before: 'Contact (',
      after: '), then see ',
    },
    {
      target: "mailto:editor@example.test,assistant@example.test?subject=Editor's%20review",
      before: "Contact '",
      after: "' then see ",
    },
    {
      target: 'mailto:editor@example.test?subject=Hello.',
      before: 'Contact (',
      after: ') then see ',
    },
  ])('preserves the full bare Lab destination $target', ({ target, before, after }) => {
    const neighbor = 'https://example.test/notes'
    const source = `${before}${target}${after}[course notes](${neighbor}).`
    expect(validateLabMarkdown(source)).toEqual({ ok: true, diagnostics: [] })
    const view = render(<Markdown source={source} />)
    const links = view.getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual([target, neighbor])
    expect(links[0].previousSibling?.textContent).toBe(before)
    expect(links[0].nextSibling?.textContent).toBe(after)
  })

  it('links bare HTTPS in Lesson prose and leaves bare HTTP, mailto and code literal', () => {
    const http = 'http://example.test/notes'
    const https = 'https://example.test/guide'
    const code = 'https://example.test/literal'
    const source = `Read ${http} and (${https}).\n\nContact mailto:editor@example.test for details.\n\n\`${code}\`\n\n    ${code}`
    expect(validateLessonMarkdown(source, 'texts.example')).toEqual([])
    const view = render(<Markdown source={source} lessonId="example" />)
    expect(view.getByText(/Read http:/)).toBeVisible()
    expect(view.getByText('Contact mailto:editor@example.test for details.')).toBeVisible()
    expect(view.container.querySelector('p code')?.textContent).toBe(code)
    expect(view.container.querySelector('pre code')?.textContent).toBe(code)
    expect(view.getByRole('link', { name: https })).toHaveAttribute('href', https)
    expect(view.getAllByRole('link')).toHaveLength(1)
  })

  it('renders inline and reference SVG data images in Lab while applying the anchor and Lesson policies', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>'
    const target = `data:image/svg+xml,${encodeURIComponent(svg)}`
    const source = `![Inline image](${target}) ![Reference image][icon]\n\n`
      + `[Inline anchor](${target}) [Reference anchor][icon]\n\n[icon]: ${target}`

    expect(validateLabMarkdown(source)).toEqual({ ok: true, diagnostics: [] })
    const view = render(<Markdown source={source} />)
    for (const name of ['Inline image', 'Reference image']) {
      expect(view.getByRole('img', { name })).toHaveAttribute('src', target)
    }
    for (const label of ['Inline anchor', 'Reference anchor']) {
      const anchor = view.getByText(label, { selector: 'a' })
      expect(anchor).not.toHaveAttribute('href')
    }

    const lessonDiagnostics = validateLessonMarkdown(source, 'texts.example')
    expect(lessonDiagnostics).toHaveLength(4)
    for (const { code, message } of lessonDiagnostics) {
      expect(code).toBe('lesson.unsafe-markdown')
      expect(message).toContain('must use HTTPS')
    }
  })

  it('rejects authored tags inside an image description', () => {
    expect(validateLabMarkdown('![{% $name %}](../diagram.png)', 'lab.md')).toMatchObject({
      ok: false,
      diagnostics: [{ message: expect.stringContaining('Image description'), span: { file: 'lab.md', line: 1 } }],
    })
  })

  it.each([
    ['{% callout %}\n{% /callout %}', /title/i],
    ['{% callout title=" " %}\n{% /callout %}', /title/i],
    ['{% callout title=42 %}\n{% /callout %}', /title/i],
    ['{% callout title="Title" open=true %}\n{% /callout %}', /open/i],
    ['{% callout title="Title" alwaysOpen=true %}\n{% /callout %}', /alwaysOpen/i],
    ['{% callout title="Title" intent="unsupported" %}\n{% /callout %}', /intent/i],
    ['{% callout title="Title" icon="unsupported" %}\n{% /callout %}', /icon/i],
    ['{% callout title="Title" title="Duplicate" %}\n{% /callout %}', /title/i],
    ['{% callout title="Title" %}\nUnclosed', /missing closing/i],
    ['{% math tex=45 /%}', /tex/i],
    ['{% math tex="" /%}', /nonempty/i],
    ['{% math /%}', /tex/i],
    ['{% math tex="x" %}{% /math %}', /self-closing/i],
    ['{% math tex=$formula /%}', /literal string/i],
    ['{% if true %}Text{% /if %}', /if/i],
    ['{% partial file="sample.md" /%}', /partial/i],
    ['{% $variable %}', /variable/i],
    ['Text {% .custom-class %}', /annotation/i],
    ['{% math tex="x" id="target" /%}', /id/i],
    ['Text {% malformed ??? %}', /expected/i],
    ['Text {% unfinished', /malformed/i],
    ['Text <b>raw HTML</b>', /raw HTML/i],
    ['<!-- raw HTML -->', /raw HTML/i],
    ['```text {% process=true %}\n{% math /%}\n```', /fence annotations/i],
  ] as const)('reports an actionable error for %j', (source, message) => {
    expect(validateLabMarkdown(source, 'broken.md')).toMatchObject({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringMatching(message), span: { file: 'broken.md', line: 1, column: 1 } }),
      ]),
    })
  })
})
