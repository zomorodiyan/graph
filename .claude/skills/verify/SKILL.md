---
name: verify
description: Build, launch, and drive the graph frontend to verify changes end-to-end
---

# Verifying the graph frontend

React + Vite PWA in `frontend/`. All data is client-side (localStorage via
`src/api/localClient.ts`); no backend needed. Gist sync (`useSyncManager`) is the
only network surface — it needs a GitHub PAT, so tests never reach GitHub: route
`https://api.github.com/**` to the fake in `e2e/fakeGist.mjs` (see below).

## Build / launch

```bash
cd frontend && npm run build     # tsc + vite build
cd frontend && npm run dev       # dev server on http://localhost:5173
cd frontend && npm run test:e2e  # browser test suite (starts its own server on :5179)
```

## Drive (headless browser)

`frontend/e2e/` holds the browser tests (`*.test.mjs`, shared helpers in
`helpers.mjs`: `seed`, `check`, `shot`, `isoFromToday`, `titles`). They use
`playwright-core` (a devDependency) with system Chrome:
`chromium.launch({ channel: 'chrome', headless: true })`. Add a new
`*.test.mjs` there for new behavior; `SCREENSHOTS=<dir>` saves screenshots.

Seed data before app load with `context.addInitScript`:
- `offline_graphs` = `'["testg"]'`
- `offline_graph_testg` = `{"metadata":{...},"structure":{...}}` (items: `{title, children: {}, context?, date?, tags?}`)

Then drive `http://localhost:5173/g/testg`.

Clipboard flows (Paste cards, copy handles) need
`context.grantPermissions(['clipboard-read','clipboard-write'], { origin })`.

## Useful selectors / surfaces

- Item cards: `.section-wrapper .section`; levels: `.layer1`, `.layer2`, `.layer3-item`; titles: `.item-title`
- "+" sub-item chips: `.layer2.add-sub`, `.layer3-item.add-sub`
- Inline editor: `.inline-edit`, title input `.inline-edit-title`
- Notes: `.item-context`, shown on the same line as their title (they wrap from there)
- Phone gestures (touch devices; `e2e/phone-gestures.test.mjs`): tap anywhere on a card opens it; swipe left on a
  row (`[data-select-path]`: a title with its note) selects it, swipe right goes up a level; a swipe up or down
  scrolls natively, also when it starts on an item; long-press drags. Drive them with real touch input —
  `finger(page)` in `e2e/helpers.mjs` (`swipe`, `swipeLeftOn`, `down`/`move`/`up`) — not dispatched events, which
  skip the browser's scrolling. On desktop: click opens, right-click or Ctrl/Cmd+click selects.
- Selection buttons (something selected): `.graph-header-buttons` (>=32rem) / `.selection-toolbar` (phone), with
  `.copy-toggle`, `.delete-toggle`, `.favorite-toggle`, `.edit-toggle`, `.addsub-toggle`, `.pastesub-toggle`, and
  `.calendar-toggle` (a link to Google Calendar; only with one dated or repeating item selected)
- Bottom bar: `.depth-toggle` (3/2/R), `.ctx-toggle`, `.theme-toggle`; breadcrumb `.breadcrumb`
- Raw view: `.section-raw` (click the `R` depth button)
- Search panel: `.search-panel-input`, chips `.search-panel-chip`, tag pills `.search-panel-tags .tag-pill`, results `.results`
- Budget panel (opens when a value tag pill like `2h`/`$50`/`580kcal` is clicked): `.budget-panel[data-kind="hours"|"money"|<unit>]`,
  pool text `.budget-pool-text`, pool blocks `.budget-pool-seg`, rows `.budget-row[data-path]` with `.budget-value` and the two
  `.budget-step` buttons (−/+), kind toggle `.budget-kind button` (icons for hours/money, `.budget-kind-text` for other units),
  budget input `.budget-input`
- Body panel (opens when a body-part tag pill like `knees` is clicked): `.body-panel`, stage
  `.body-stage.standing` (narrow) / `.body-stage.lying` (wide), figure parts `.body-figure g[data-part]`
  (`.has` when the part has items, `.sel` when selected; click a `path` inside), cards
  `.body-card[data-part]` (the part is the `.layer1` title, its items `.layer2` chips)
- Both panels: bar `.tag-panel-bar`, collapse `.tag-panel-toggle`, close `.tag-panel-close`
- Sync (automatic; `useSyncManager.ts`): the status mark `.agent-chat-input-row .sync-toggle` with
  `data-phase` = `off|idle|pending|syncing|offline|error` (always on `/`; inside a graph only when not
  idle/off); tap = sync now (or the Keys panel when `off`), long-press = `.agent-guide-modal`
  (block `[data-block="anywhere"]` shows the GitHub MCP connector URL, gist id and skill URL).
  Seed `gist_pat` (legacy localStorage token, moved to the session) and `gist_id` in localStorage;
  fake GitHub with `e2e/fakeGist.mjs` (`fakeGist(ctx, { files, meta, commits, revisions })`,
  `setFile()` = "an agent wrote", `waitForPatch()`, `patches()`, `meta()`). Statuses live in
  `sync_status_<name>` (`remoteHash`, `other`), the kept-aside version in `sync_other_<name>`.
- Sync banner (a second version kept aside): `.sync-banner--header` (>=32rem) / `--footer` (phone),
  `data-source` = `remote|local|before-restore|restored`, `.sync-banner-swap`, `History`, `.sync-banner-dismiss`;
  home-page badge `.sync-badge--conflict`
- History: graph card → edit zone → `History` button (the editor stays open underneath) → `.history-modal`,
  rows `.history-row[data-version]` with `.history-when` (toggles `.history-preview`), `.history-meta`,
  `.history-restore` / `.history-current`, `.history-more`
- Agent files served at `/agent/SKILL.md` and `/agent/gist.mjs` (dev server and build; source `src/agent/`)
- Text format round-trip: paste via the `Paste` card exercises `parseMarkdownStructure`;
  the copy handle on the menu page (`/`, `.copy-handle`) exercises `serializeStructure`
- Verify state via `localStorage.getItem('offline_graph_<name>')` in `page.evaluate`

## Gotchas

- Item keys are normalized titles (`"New Item"` → `new_item`); createItem suffixes
  duplicates (`new_item_2`).
- Clicking an item title only navigates when the item has children.
