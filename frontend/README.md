# Available Scripts

In the project directory, you can run:

### `npm start` / `npm run dev`

Runs the app in development mode with Vite.<br />
Open [http://localhost:3000](http://localhost:3000) to view it in the browser.
`/query` and `/img` are proxied to `localhost:8000`.

### `npm run typecheck`

Type-checks the TypeScript sources with `tsc --noEmit`.

### `npm test`

Runs the Vitest suite once (jsdom). Use `npm run test:watch` for watch mode.

### `npm run build`

Builds the production bundle into the `dist` folder.

### `npm run demos`

Starts the separate demo server. Open the URL Vite prints to enter the Learning
catalog. Use a catalog link or open a Lesson directly, for example
`/learning/caesar-v2?lang=zh-CN`. The demo server accepts `en-US` and `zh-CN` in
the `lang` parameter.

Teaching SPN v2 opens its trace immediately. In Sliding-window key schedule,
edit the master key and choose Next to inspect the round-key windows. Both use
the same Learning session and Worker as the other catalog Lessons.

The production app served by `npm run dev`, `npm start`, or `npm run build` has
its own Home and reads Learning content from its configured service.

### `npm run gen`

Regenerates GraphQL TypeScript documents from `schema/schema.gql`.

## Build-time environment

Public variables must use the `VITE_` prefix (for example `VITE_FEEDBACK_URL`).
Anything exposed this way is visible in the browser bundle — never put secrets here.

## Toolchain

Use the Node version in `.nvmrc` (exact `engines.node` / bundled npm in
`engines.npm`) and install with `npm ci` so the lockfile is respected.
`engine-strict` rejects other Node/npm versions. `legacy-peer-deps` is required
while Apollo Client 3.4 still has conflicting optional peers with React 19;
issue #16 will refresh that GraphQL client graph.

The SPA runtime is React 19 / Blueprint 6 / Emotion 11 / TypeScript 6. Deprecated
`ReactDOM.render` usage was cleared in a React 18.3 diagnostic pass before the
19.x upgrade; Blueprint overlays run under `OverlaysProvider`.
