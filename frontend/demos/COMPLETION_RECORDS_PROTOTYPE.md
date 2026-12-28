# Completion Records filter and earliest-completion highlight prototype

Throwaway UI exploration for
[#169](https://github.com/CSUwangj/cryptography-learning/issues/169).
Question: how should the optional User ID regex filter and the per-Lab
earliest-completion highlight look inside the existing Completion Records
Academic Register?

Settled directions from maintainer review:

- Filter uses the **B card** treatment, placed below the summary/export row,
  and is **collapsed by default**.
- The invalid-initial-default **auto-expand exception stays**.
- `Observed Labs` continues to be recalculated from the **currently displayed
  users**.
- UI copy uses neutral **User / User ID** terminology. Production Completion
  Records copy and the matrix header are updated to the same neutral wording.
- Earliest-completion highlight is now a curated **7-option selectable list**:
  hide earliest completion and six retained themes, ordered hide option first,
  then plain styles, then ornate styles. Rows show only the preview swatch and
  style name; descriptions and plain/ornate labels are not shown.
- That selector is a **user-facing control on the page**, placed at the top
  right of the page header beside the title/disclaimer (not the prototype
  floating bar). The floating bottom bar remains only as a prototype helper
  that stays synced.
- The legend explanation copy is kept, but the legend is not displayed when
  "Hide earliest completion" is selected.

## First-pass checklist

- **Target route:** production `/completion/:courseRunId?`
  (`frontend/src/completion_board/CompletionRecordsPage.tsx`). The preview is
  hosted by the throwaway demo entry `/completion-prototype.html` because the
  production route reads GraphQL data and needs a backend.
- **Production reuse:** real `Shell` from `frontend/src/app` (navigation,
  language selector, light/dark theme control); production neutral
  `completion.*` translations (`title`, `courseRun`, `observedLabs`,
  `records`, `matrix`, `totals`, `cellRecorded`, `cellNotRecorded`,
  `completionTime`, `exportCsv`) and the `--completion-*`/`--app-*` theme
  variables; Blueprint 6 `Button`, `InputGroup`, `Tooltip`, `Intent` and
  `IconNames`; `applicationIcons`; the real `downloadCompletionRecordsCsv` /
  `completionRecordsCsv` export contract. The register header, double rule,
  summary and matrix geometry follow the production styled components.
- **Production copy changes applied here:** `frontend/src/app/i18n/locales/en-US/translations.json`
  and `zh-CN/translations.json` now use User wording for
  `completion.disclaimer`, `completion.student` (matrix header) and
  `completion.students` (summary label). The corresponding unit and e2e
  assertions were updated. Internal GraphQL/domain fields (`studentId`,
  `students`) and the legacy CSV header (`name`) remain unchanged.
- **Stand-ins and departures:** the prototype entry supplies a local Apollo
  link returning empty Learning and Practice catalogs for `Shell`; the matrix
  is the synthetic fixture in `completionRecordsPrototypeFixture.ts`; filter
  and highlight code is prototype-only and never calls GraphQL; register styles
  are copied locally because the production subcomponents are private;
  deployment default is simulated by the fixture `^2026` or the `?default=`
  preview parameter; prototype-only copy (neutral disclaimer, collapsed-filter
  actions, highlight names) lives in
  `locales/*/completionPrototype.json`. The real CSV serializer still emits its
  legacy `name` header column while mapping prototype `userId` values into
  `studentId` at the export boundary. `Observed Labs` is recalculated as the
  number of Labs with at least one recorded cell in the displayed users — this
  is the confirmed behavior. The on-page highlight selector, highlight styling
  and legend are prototype-only and are not yet wired into the production
  page; the floating bottom bar is a prototype helper, not product UI.
- **Fixed boundaries:** `Shell`, other routes, production register layout,
  serif heading, double rule, sticky identifier column, local table horizontal
  scroll, summary layout, Export CSV control, CSV format (header, Lab columns,
  user IDs, UTC timestamps, blank cells, no ranking or extra fields),
  keyboard/focus behavior, narrow-screen containment.
- **Blueprint and theme:** Blueprint 6 components/classes and theme behavior
  are used directly; prototype-only highlight and error colors are scoped CSS
  variables with `body.bp6-dark` overrides. Light and dark themes were
  inspected.

## Filter panel (B card, below summary, collapsed by default)

- Always below the summary/export row and above the legend/table.
- Collapsed header: serif "User filter" title, active expression chip
  (`All users` when empty), status badge (`Showing 3 of 5 users` or
  `Invalid expression`), and `Show filter` toggle. No input is visible or
  focusable while collapsed.
- Expanded card: header shows `Hide filter`, status badge; body contains
  `FILTER BY USER ID` label, filter icon + monospace regex input, Clear,
  Restore default, terse example (`2026` matches `2026-ada` and
  `ext-18002026`; `^2026` matches only `2026-ada`; clearing shows everyone),
  default note, and an inline error alert when invalid.
- Toggle is a real button with `aria-expanded` / `aria-controls`. The body
  remains mounted with `hidden` so the control target is always valid.
- Default valid view opens collapsed. `?filterOpen=1` opens directly and
  updates while toggling. An invalid initial deployment default opens
  automatically so the error and Clear/Restore controls are reachable; a
  manually collapsed invalid state shows the invalid badge and red chip and
  reopens with Show filter.
- No user-facing "student", "学号", "学生" or "cohort" wording remains in the
  prototype UI; the fixture uses generic IDs (`2026-ada`, `2026-grace`,
  `2026-linus`, `ext-18000001`, `ext-18002026`).

## Earliest-completion highlight list (7 options)

The **user-facing selector lives in the page header**, right-aligned beside the
title and disclaimer, above the double rule and summary row. It fits the header
whitespace without competing with the Export CSV button. The legend
swatch/explanation remains on its own line directly above the matrix when
earliest highlights are shown. The selector is labeled "Earliest highlight" /
"首个完成高亮"; its trigger shows a live preview swatch, the current style
name, and a caret; opening it reveals the selectable list of all seven choices
anchored below the trigger. Each row shows only a live preview swatch and the
localized style name; descriptions and plain/ornate labels are intentionally
omitted. The list closes on selection, outside pointer-down, or `Escape`; the
trigger exposes `aria-expanded` / `aria-controls`, and the selected row uses
`aria-pressed` / `data-selected`. The legend is omitted when "Hide earliest
completion" is selected, while the header selector remains visible so users can
change the style back.

The floating bottom bar is prototype-only chrome: it has prev/next arrows, the
synchronized current swatch/name, index metadata, and hint. Selecting in either
place updates the same URL-backed state.

| Order | Option | id | Notes |
| --- | --- | --- | --- |
| 1 | 不显示首个完成 / Hide earliest completion | `none` | No earliest marks, no `data-earliest`, normal `Recorded` labels, tooltips remain; legend explanation hidden and omitted from DOM. |
| 2 | 静线内框 / Quiet Inset | `you-plain-1` | Default option: fine green inset rule with faint inner outline. |
| 3 | 金色短划 / Gold Underline | `astra-plain-2` | Short gold line beneath the checkmark. |
| 4 | 折页角 / Folded Corner | `astra-plain-3` | Ink triangle in the upper-right corner. |
| 5 | 放射金印 / Sunburst Seal | `astra-ornate-2` | Green ring, gold rays, flanking gold line. |
| 6 | 月桂双枝 / Laurel Sprigs | `astra-ornate-3` | Green leaves and gold stems on both sides. |
| 7 | 描金角框 / Gilt Bracket Frame | `sol-ornate-1` | Fine inset frame with gold corner brackets. |

Rows are ordered hide option, then the plain group (Quiet Inset, Gold
Underline, Folded Corner), then the ornate group (Sunburst Seal, Laurel
Sprigs, Gilt Bracket Frame). Plain/ornate grouping is ordering only and is not
displayed as a label. Round 1 A was removed from the final page choices.

- Default selection is `you-plain-1` (Quiet Inset). `?highlight=<id>` persists
  through reload; invalid or removed ids (including `round1-a`) fall back to
  Quiet Inset.
- `←` / `→` arrows cycle all seven options; arrows are ignored when focus is
  in an input, textarea, select, or contenteditable element; `Escape` closes
  the open page list and returns focus to its trigger.
- The legend explanation copy stays:
  "Highlighted cells mark the earliest recorded completion in each Lab for the
  displayed users." / "带标记的单元格表示当前显示用户中各实验最早记录的完成时间。"
  It and its preview swatch are absent when `none` is selected.
- Every visible highlight style is applied to both the earliest `<td>` and the
  44x30 preview/legend swatch. Empty cells never receive a highlight.
  Earliest cells keep the completion-time tooltip and expose
  `Recorded — earliest completion in this Lab` / localized equivalent; regular
  cells stay `Recorded` / localized.
- Unselected styles were removed from the option list, highlight modules and
  locales so the picker displays only the curated seven. CSS definitions live
  in `completionRecordsPrototypeHighlightPresets.ts` (`none`),
  `completionRecordsPrototypeHighlightYou.ts`, `Astra` (plain then ornate), and
  `Sol`, sharing `completionRecordsPrototypeHighlightTypes.ts`. The table uses
  low-specificity `:where(...)` base rules so each option can set its own
  border, background, shadow and pseudo-elements.

## Behavior exercised in the prototype

- Uses JavaScript regular-expression search on User ID without inserted
  anchors: `2026` matches `2026-ada`, `2026-grace`, `2026-linus`, and
  `ext-18002026`; `^2026` matches only the first three. Empty expression
  matches everyone; short example is shown near the field.
- Default expression is shown in the collapsed chip and editable when
  expanded; Clear and Restore default work; reload re-applies the deployment
  default (`?default=none` simulates no deployment value, and
  `?default=%5E2026%5B` simulates an invalid default).
- Invalid expression after a valid view keeps the last valid rows, totals and
  highlights, shows the invalid badge/chip, keeps the full alert in the
  expanded body, and disables CSV export.
- Invalid initial default with no prior valid view withholds the table, totals
  and highlights, does not report a zero-user view, keeps the input editable,
  shows Clear / Restore default, and disables CSV export.
- Correcting an invalid expression or clearing it updates the view. A valid
  expression matching nobody shows an empty result and disabled export.
- Displayed totals are recomputed from displayed rows (Users, Observed Labs,
  Completion Records).
- Earliest completion is compared per Lab within displayed rows at recorded
  second precision; ties all receive the selected style. For `^2026`, the five
  earliest cells are `2026-ada` affine, `2026-grace` affine, `2026-ada`
  vigenere, `2026-linus` caesar, and `ext-18002026` xor.
- Selecting `none` hides the legend explanation and all earliest marks; the
  table stays visible, the page selector remains available, each recorded cell
  exposes normal `Recorded` labeling, and tooltips still show completion times.
- CSV export uses the real serializer on the displayed users: matching rows,
  preserved Lab columns and UTC timestamps, blank cells, no ranking fields; no
  export for invalid input or empty results.

## Run the preview

```sh
cd frontend
npm run demos
```

Open the printed URL with `/completion-prototype.html`, for example:

- `http://127.0.0.1:3000/completion-prototype.html?lang=en-US`
  (default: filter collapsed, highlight `you-plain-1`)
- `http://127.0.0.1:3000/completion-prototype.html?lang=zh-CN`
- `http://127.0.0.1:3000/completion-prototype.html?filterOpen=1`
- `http://127.0.0.1:3000/completion-prototype.html?highlight=none`
- `http://127.0.0.1:3000/completion-prototype.html?highlight=astra-ornate-2`
- `http://127.0.0.1:3000/completion-prototype.html?highlight=sol-ornate-1`
- `http://127.0.0.1:3000/completion-prototype.html?default=none`
- `http://127.0.0.1:3000/completion-prototype.html?default=%5E2026%5B`

Vite may select another port if 3000 is in use; use the printed address.
The preview switches language live through the real Shell menu.

## Verification (2026-12-28)

- Planner preview (`python3 scripts/test_plan.py local --explain`) was run
  before checks. The worktree also contains unrelated terminal work by another
  owner; those files were not modified, staged, or included in the scoped
  checks below.
- Pinned Node 24.18.1, through `scripts/local_check.py`:
  - Scoped `npx eslint` on the prototype entry/page/fixture/types/presets and
    the three curated highlight modules, plus the touched completion route
    test and completion e2e specs, passed.
  - `npm run typecheck` passed.
  - `npm test -- --maxWorkers=1 src/app/CompletionRecords.routes.test.tsx src/app/i18n/noEmbeddedUiResources.test.ts`
    passed 65 tests (includes production neutral User ID header, Users summary
    label, and localized copy assertions).
  - `npx playwright test --project=chromium e2e/completion-records-layout.spec.ts`
    passed: production page renders the `User ID` header and keeps desktop/mobile
    containment with local matrix scroll.
- Headless Chromium checks against the Vite demo server (1280x1000 and 320x720,
  light and dark, en-US and zh-CN):
  - Default loads `you-plain-1`; five earliest cells marked; legend visible
    above the matrix; page selector visible at the top right of the header;
    bottom bar shows no dropdown of its own; filter collapsed.
  - Page selector opens a list of exactly 7 choices showing only preview
    swatches and names, in order: Hide earliest completion, Quiet Inset, Gold
    Underline, Folded Corner, Sunburst Seal, Laurel Sprigs, Gilt Bracket Frame.
    No descriptions, tone tags, or Round 1 A appear. Desktop panel shows all 7
    at 1280x1000 (`top 215`, `bottom 573`, `scrollHeight === clientHeight`);
    mobile 320px panel fits within the 720px viewport (`top 297`, `bottom 599`),
    scrolls internally, and causes no document horizontal overflow.
  - Selecting `none` from the page selector hides the legend explanation and
    all earliest marks while keeping the selector visible; recorded cells
    report normal `Recorded` / `已记录`; bottom bar shows `1 / 7` and stays in
    sync; URL persists on reload.
  - `?highlight=round1-a` falls back to Quiet Inset and Round 1 A is absent from
    the list. Retained styles keep their applied CSS; legend/earliest marks
    restore when returning from `none`.
  - Outside click closes the page list; Escape closes it and returns focus to
    the trigger; bottom-bar arrows and global `←` / `→` cycle both controls and
    wrap across all seven options; input focus ignores arrow keys.
  - Header/control geometry at 900/820/600px widths has no heading overlap; at
    820px and below the header stacks cleanly. Light and dark page-control
    colors were checked; no page errors.
  - Filter invalid-initial exception still opens the panel, shows
    `Invalid expression`, hides the table/totals, disables Export CSV; `?default=none`
    leaves the panel collapsed.
- Earlier full 18-style light/dark contact-sheet review covered the rendering
  of the six retained themes; this round rechecked them through the curated
  picker list and programmatic DOM/computed-style checks.
- Not run: full `npm run lint`; other planner-selected unit tests and
  `browser_terminal` / `demo_browser` (unrelated terminal/demo paths); the
  relay-backed `completion-records.spec.ts` (requires `COMPLETION_RELAY_URL`,
  expectation updated); full build, backend and Docker checks.

## Decision status

Confirmed for this prototype:

1. Filter: B card under summary, collapsed by default; invalid-initial
   auto-expand exception retained; `Observed Labs` computed from displayed
   users.
2. Highlight list: hide earliest completion and the six retained themes,
   ordered plain then ornate while showing names only (no descriptions or
   tone labels); Round 1 A removed; legend explanation hidden when
   hide-earliest is selected; production copy/header switched to neutral User
   terminology; the selector is on the page as a user-facing control placed at
   the top right of the header.

Open items for the maintainer:

1. Confirm the default highlight option (`you-plain-1` currently).
2. Decide whether to promote the on-page selector and curated highlight styles
   from the prototype into the production Completion Records page.
