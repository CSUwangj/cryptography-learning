# Author Lab Descriptions and Lesson prose

A Lab Description is a UTF-8 Markdoc file. In a Lesson locale YAML file, write
Step prose in the `texts` value named by that Step's `prose` field. Use a YAML
literal block (`|`) for paragraphs, fences and other multiline content.

The static profile supports paragraphs, headings, emphasis, lists, quotations,
inline, indented and fenced code, pipe tables, links, images, formulas and
callouts. Use hash-prefixed headings or underline a heading with `=` or `-`.
Set a language on a code fence for syntax highlighting. Inline code, blocks
indented by four spaces and ordinary code fences display Markdoc tags and HTML
literally. In prose, use HTML entities such as `&lt;` to display an angle bracket.

Raw HTML, front matter, variables, conditions, includes, annotations and
custom components are outside the profile. The same rules apply in the
application and the source validator.

## Formulas and callouts

Use a self-closing `math` tag with a nonempty quoted TeX string for inline math.
Double each TeX backslash inside the attribute. Use a fence labeled `math` for
a display formula and write TeX in the fence body. Invalid TeX fails validation
even inside a collapsed callout.

~~~~markdoc
Here is **ordinary prose** and an inline formula {% math tex="x^2" /%}.

```math
x + y
```

{% callout title="Check the input" intent="warning" %}

Check the input length.

{% /callout %}
~~~~

For example, write `{% math tex="\\frac{1}{2}" /%}` for an inline fraction.

Every callout needs a nonempty quoted title. The available intents are
`none`, `primary`, `success`, `warning` and `danger`. Leaving out `intent`
selects `none`. Supply a Blueprint icon name such as `icon="book"` to
override the intent's default icon. An unknown icon is a validation error.
Students can expand each initially collapsed callout with the keyboard
or pointer.

## Links and images

Use inline references such as `[Diagram](assets/diagram.png)` or reference
definitions such as `[diagram]: assets/diagram.png`. Put a blank line before
the definitions. The same document rules apply to images in either form.

- Lab links support HTTP, HTTPS, mailto, tel, local fragments, and relative
  URLs including root-relative and protocol-relative forms. Bare HTTP, HTTPS
  and `mailto:` addresses in Lab prose become links. Lab image URLs,
  including SVG data URLs, go directly to the image element. An anchor with
  an SVG data URL has no navigable destination. The browser resolves relative
  targets against the Practice page URL.
- Lesson links and images support HTTPS, local fragments and paths within
  `assets/`. Bare HTTPS addresses become links. Bare HTTP addresses remain
  text, and explicit HTTP links and images fail validation. Asset paths exclude
  empty, `.` and `..` segments and any query string or fragment. The renderer
  resolves Lesson assets under `/learning-assets/<lesson-id>/`.

Validation checks reference syntax and policy. It does not look up files, fetch
URLs or verify anchor targets.

## Migrate old math and callouts

Replace dollar-delimited formulas with a `math` tag or fence, and replace
colon callouts with a paired `callout` tag. Legal prose such as `$x^2$`,
`$$x+y$$` or `::: warning Old callout` remains visible text. A passing
validation report cannot establish that every intended formula or callout
was migrated. Review the rendered prose.

The synthetic Lab example contains all five callout intents, both formula
forms, literal old syntax and tags displayed inside code. The Lesson example
contains English and Chinese prose and uses the Lesson asset route. The
invalid Lab contains malformed TeX inside a callout, and the invalid Lesson
uses a parent-relative image path as a link destination.
[Lab example](../frontend/src/document_profile/fixtures/lab-valid.md) ·
[Lesson example](../frontend/src/document_profile/fixtures/lesson-valid) ·
[Invalid Lab example](../frontend/src/document_profile/fixtures/lab-invalid.md) ·
[Invalid Lesson example](../frontend/src/document_profile/fixtures/lesson-invalid)

The validator reports document errors with a file and position when available.
Correct the authored file and run validation again. The app displays a prose
error for an invalid Lab Description and keeps its configured connections
available. An invalid Lesson uses the existing Lesson error view.
