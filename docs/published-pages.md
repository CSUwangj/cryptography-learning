# Publish pages in Learning and Practice

A Published Page can contain a course resource, a tool, or a report template.
It appears after the Lessons or Labs of one existing category and is separate
from Lab Descriptions, static Markdoc, and Lessons. Public supplies the host.
Content authors the catalog, browser ES modules, and assets. Infrastructure
publishes and restores them.

## Install and register

Publish the files under `/resources/published-pages/` on the same origin as Public.
With the included web image, put them in `resources/published-pages/` under the
mounted content directory. Create `resources/` in the content directory before
starting the image. The startup script links the entire `resources/` directory
into the static root only if there is no existing static target. Once the link
is in place, replacing published files does not require a new Public build. No
installation is needed for sites without Published Pages.

Before upgrading a site that uses `resources/course-pages/`, copy the complete
publication tree into `resources/published-pages/`. The new host does not read
the old directory. Keep the old tree if you need to roll back the Public build.
Catalog fields, relative module paths, and Learning and Practice links stay the same.

The host reads `/resources/published-pages/catalog.json`, a JSON array in display
order. Each object supplies these fields:

| Field | Contract |
| --- | --- |
| `id` | Stable, case-sensitive page ID using letters, digits, `_` or `-`. It must be unique across the whole catalog, including both destinations. |
| `destination` | `learning` or `practice`. Omit it for an existing Practice registration. |
| `category` | Exact existing category ID in the selected destination, not its translated name. A page has one placement. |
| `titles` | Nonblank strings for both `en-US` and `zh-CN`. |
| `module` | Relative path below `/resources/published-pages/` ending in `.js` or `.mjs`. Directory names and the filename stem use letters, digits, `_` or `-`. No leading slash, traversal, origin, query or fragment. |

The host omits invalid rows and every row with a repeated page ID, including a
valid row whose ID is also used by an invalid row. It checks the category in the
row's destination even if the same ID exists in both destinations. A Lesson or
Lab may share a page's ID because its link has a different form.

Use `/learning/<category>/pages/<id>` or `/practice/<category>/pages/<id>`.
For a category ID with characters other than ASCII letters, digits, `_` or `-`,
open the page from navigation and copy the address. The URL uses `~` followed by
the lowercase hexadecimal UTF-8 bytes of that category ID. Use the original,
unencoded category ID in the catalog. Links select only registered category and
page IDs. The URL cannot choose a different catalog or module.

Serve the catalog as `application/json` and modules and imported JavaScript as
`text/javascript` or another browser-supported JavaScript MIME type. Serve files
at their published URLs without redirects. The browser must be able to load the
published JavaScript directly. Compile TypeScript or JSX before publishing. Use
relative ESM imports for dependencies in the same version
directory. Public provides no package resolver, libraries or app APIs. Resolve
assets with `new URL('./filename.ext', import.meta.url)`, not relative to the
page route. Serve each asset with its appropriate content type.

## Replace and remove

Publish the entire changed module, dependency and asset directory under a new
version path, then replace `catalog.json` to point to it. Do not overwrite versioned
files or change only the entry URL while reusing mutable dependency or asset URLs.
When configuring HTTP caching, allow the fixed catalog to revalidate and cache
versioned files by their immutable URLs. After a completed change, reload the
page and reopen navigation. Existing tabs do not poll. To move a page, change
its `category` or `destination` without changing its `id`. To remove it, delete
its catalog row. Old placements will no longer open after refresh. An empty
array removes all Published Page links. Old files need not remain available. A student
can use Retry after the files have been restored.

## Use the page interface

Export `render({ root, prefs })`. Public supplies an empty container and the current
`prefs.language` (`en-US` or `zh-CN`) and `prefs.theme` (`light` or `dark`). Return
`{ update(prefs), destroy() }` synchronously. Keep editor state inside each
`render` call. `update` adjusts the mounted view without replacing its controls.
The module chooses its own document language, for example with `lang` on its
content. Public localizes the navigation, breadcrumb, title and host messages.

A Learning page also receives `location` and `setLocation(value)` in `render`.
`location` is the decoded `location` query value, or `null` if the address has
none. Interpret it inside the module, including values the current version no
longer recognizes. When the displayed position changes, call `setLocation`
with its string value, or `null` to remove it. This replaces the current address
without adding a history entry or remounting the page. Other query values and
the fragment stay in place. Use `URLSearchParams` when building a location
link. Include only a shareable position, never input, answers or drafts. A
reload or fresh tab restores the position but not local input. Practice modules
keep the original `render({ root, prefs })` interface.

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

Save these four files at the named paths relative to `resources/published-pages/`.
The synthetic content in this checkout has the Learning category `fundamentals`
and the Practice category `classical`. On another site, replace them with existing
category IDs in their respective destinations.

- In Learning, open **Learning notes** or visit
  `/learning/fundamentals/pages/learning-notes?location=notebook%2Fgreen`.
  Choose a colour, copy the new address and open it in another tab. The colour
  is selected there, but the note is empty. Changing shell language or theme
  keeps the note and colour in the original tab.
- In Practice, open **Sample notes** or visit `/practice/classical/pages/sample-notes`.
  This registration uses the same module without the location interface.

### `catalog.json`

```json
[
  {
    "id": "sample-notes",
    "category": "classical",
    "titles": { "en-US": "Sample notes", "zh-CN": "示例笔记" },
    "module": "notes-v1/entry.js"
  },
  {
    "id": "learning-notes",
    "destination": "learning",
    "category": "fundamentals",
    "titles": { "en-US": "Learning notes", "zh-CN": "学习笔记" },
    "module": "notes-v1/entry.js"
  }
]
```

### `notes-v1/entry.js`

```js
import { sampleLabel } from './labels.js'

export function render({ root, prefs, location, setLocation }) {
  const section = document.createElement('section')
  section.lang = 'en-US'
  section.dataset.examplePublishedNotes = ''
  section.innerHTML = `
    <style>
      [data-example-published-notes] label { display: block; margin-block: 0.5em; }
      [data-example-published-notes][data-theme="dark"] { color-scheme: dark; }
      [data-example-published-notes][data-theme="light"] { color-scheme: light; }
      [data-example-published-notes] input { max-width: 100%; box-sizing: border-box; }
    </style>
    <p data-entry>Sample editor</p>
    <p data-dependency></p>
    <p data-sample></p>
    <label>Note <input></label>
    <label>Colour <select><option>Blue</option><option>Green</option></select></label>
    <p data-location></p>
    <p data-prefs></p>`
  const colour = section.querySelector('select')
  const position = section.querySelector('[data-location]')
  if (setLocation) {
    function showLocation(value) {
      if (value === null || value === 'notebook/blue') {
        colour.value = 'Blue'
        position.textContent = 'Blue notebook'
      } else if (value === 'notebook/green') {
        colour.value = 'Green'
        position.textContent = 'Green notebook'
      } else {
        position.textContent = 'Notebook unavailable. Choose a colour.'
      }
    }
    showLocation(location)
    colour.onchange = () => {
      const value = `notebook/${colour.value.toLowerCase()}`
      showLocation(value)
      setLocation(value)
    }
  }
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
