# Publish course pages in Practice

A course page is a separately deployed browser ES module. It appears after the
Labs of one existing Practice category. Public supplies the host. Content authors
the catalog, modules, and assets. Infrastructure publishes and restores them.
Course pages are separate from Lab Descriptions, static Markdoc, and Lessons.

## Install and register

Publish the files under `/resources/course-pages/` on the same origin as Public.
With the included web image, put them in `resources/course-pages/` under the
mounted content directory. Create `resources/` in the content directory before
starting the image. The startup script links the entire `resources/` directory
into the static root only if there is no existing static target. Once the link
is in place, publishing course files does not require a new Public build. No
installation is needed for sites without course pages.

The host reads `/resources/course-pages/catalog.json`, a JSON array in display
order. Each object supplies these fields:

| Field | Contract |
| --- | --- |
| `id` | Stable, case-sensitive page ID using letters, digits, `_` or `-`. It must be unique across the whole catalog, even across categories. |
| `category` | Exact existing Practice category ID, not its translated name. A page has one placement. |
| `titles` | Nonblank strings for both `en-US` and `zh-CN`. |
| `module` | Relative path below `/resources/course-pages/` ending in `.js` or `.mjs`. Directory names and the filename stem use letters, digits, `_` or `-`. No leading slash, traversal, origin, query or fragment. |

Invalid rows and all rows with a repeated ID are omitted. A Lab may have the
same ID as a page. For example, a page registered as `classical` / `sample-notes`
opens at `/practice/classical/pages/sample-notes`; the Lab route has no `pages`
segment. For a category ID with characters other than ASCII letters, digits,
`_` or `-`, open the page from Practice Navigation and copy the URL from the
address bar. The public URL encodes that category segment; the catalog still
uses the original category ID. Links select only registered category and page
IDs. The URL cannot choose a different catalog or module.

Serve the catalog as `application/json` and modules and imported JavaScript as
`text/javascript` or another browser-supported JavaScript MIME type. Serve files
at their published URLs without redirects. The browser must be able to load the
published JavaScript directly. Compile TypeScript or JSX before publishing. Use
relative ESM imports for dependencies in the same version
directory. Public provides no package resolver, libraries or app APIs. Resolve
assets with `new URL('./filename.ext', import.meta.url)`, not relative to the
Practice route. Serve each asset with its appropriate content type.

## Replace and remove

Publish the entire changed module, dependency and asset directory under a new
version path, then replace `catalog.json` to point to it. Do not overwrite versioned
files or change only the entry URL while reusing mutable dependency or asset URLs.
When configuring HTTP caching, allow the fixed catalog to revalidate and cache
versioned files by their immutable URLs. After a completed change, reload the
page and reopen navigation. Existing tabs do not poll. To move a page, change
`category` without changing its `id`. To remove it, delete its catalog row. Old
placements will no longer open the page after refresh. An empty array removes all
course links. Old files need not remain available; an interrupted publication can
be repaired manually. A student can use Retry after the files have been restored.

## Use the page interface

Export `render({ root, prefs })`. Public supplies an empty container and the current
`prefs.language` (`en-US` or `zh-CN`) and `prefs.theme` (`light` or `dark`). Return
`{ update(prefs), destroy() }` synchronously. Keep editor state inside each
`render` call. `update` adjusts the mounted view without replacing its controls.
The module chooses its own document language, for example with `lang` on its
content. Public localizes the navigation, breadcrumb, title and host messages.

`destroy` runs when leaving a mounted page. Remove DOM and styles owned outside
the container, unregister listeners, clear timers and cancel or ignore pending
work. If startup fails partway through, the module must release any resources it
acquired before throwing. Leaving and returning, using history to reenter, or
refreshing starts a fresh instance even if the browser reuses the module code.

Install only trusted, reviewed code and dependencies. They run in the same
window as Public; this interface is not a sandbox. Code can access the shell and
its CSS can change it. Keep styles scoped to your own content. Do not place
unreviewed or user-uploaded JavaScript in this public directory.

## Run the synthetic notes example

Save these four files at the named paths relative to `resources/course-pages/`.
Use a Practice catalog with the `classical` category, such as the synthetic
content in this checkout. Otherwise replace `classical` with a category ID on
that site. Open Practice Navigation, select the category, and choose **Sample
notes**, or open `/practice/classical/pages/sample-notes` directly. Type a note
and choose a colour. Change the shell language or theme; the note and colour
stay in place. Leave and reopen the page to start with empty input.

### `catalog.json`

```json
[
  {
    "id": "sample-notes",
    "category": "classical",
    "titles": { "en-US": "Sample notes", "zh-CN": "示例笔记" },
    "module": "notes-v1/entry.js"
  }
]
```

### `notes-v1/entry.js`

```js
import { sampleLabel } from './labels.js'

export function render({ root, prefs }) {
  const section = document.createElement('section')
  section.lang = 'en-US'
  section.dataset.exampleCourseNotes = ''
  section.innerHTML = `
    <style>
      [data-example-course-notes] label { display: block; margin-block: 0.5em; }
      [data-example-course-notes][data-theme="dark"] { color-scheme: dark; }
      [data-example-course-notes][data-theme="light"] { color-scheme: light; }
      [data-example-course-notes] input { max-width: 100%; box-sizing: border-box; }
    </style>
    <p data-entry>Sample editor</p>
    <p data-dependency></p>
    <p data-sample></p>
    <label>Note <input></label>
    <label>Colour <select><option>Blue</option><option>Green</option></select></label>
    <p data-prefs></p>`
  section.querySelector('[data-dependency]').textContent = sampleLabel
  root.append(section)

  const request = new AbortController()
  const sample = section.querySelector('[data-sample]')
  fetch(new URL('./sample.txt', import.meta.url), { signal: request.signal })
    .then(response => {
      if (!response.ok) throw new Error('Missing sample')
      return response.text()
    })
    .then(text => { if (!request.signal.aborted) sample.textContent = text })
    .catch(() => { if (!request.signal.aborted) sample.textContent = 'Sample unavailable.' })

  function update(next) {
    section.dataset.theme = next.theme
    section.querySelector('[data-prefs]').textContent = `${next.language} / ${next.theme}`
  }
  update(prefs)
  return {
    update,
    destroy() {
      request.abort()
      section.remove()
    },
  }
}
```

### `notes-v1/labels.js`

```js
export const sampleLabel = 'A note about colour'
```

### `notes-v1/sample.txt`

```text
The sample starts with a blue notebook.
```
