---
name: graph
description: Read and edit the user's Graph Memory app data (personal graphs synced via a private GitHub Gist) — list graphs, view one as Markdown, or edit/add items in it
---

# Graph Memory access

The user has a personal graph app (github.com/zomorodiyan/graph) whose data lives
in one private GitHub Gist — one `<name>.txt` file per graph, plus `_graph_meta.json`.
Each `.txt` file's content is real Markdown, the same text the app's "Raw view" shows.
There are two ways in, both through that Gist:

- **With a shell and Node:** `scripts/gist.mjs` (below) — list, read, write — using the
  same token the user pastes into the app.
- **Without a shell (any MCP client):** GitHub's own hosted MCP server, gists toolset —
  see "Without a shell" below. Nothing to install.

The app serves the latest copy of this file at `<app URL>/agent/SKILL.md` and the
script at `<app URL>/agent/gist.mjs`.

## One-time setup (only if `~/.graph-agent/config.json` doesn't exist yet)

Tell the user to run this themselves in their own terminal (not through you), so
the token never passes through the chat transcript. See the setup command above.

## Commands

Run with Node from anywhere (no install step, no network except GitHub's API):

```
node ~/.claude/skills/graph/scripts/gist.mjs list
node ~/.claude/skills/graph/scripts/gist.mjs read <name>
node ~/.claude/skills/graph/scripts/gist.mjs write <name> <file>   # or pipe via stdin with "-"
```

`write` replaces the whole graph's content — always `read` first, edit the text,
then `write` the full result back (there's no partial/line-level edit endpoint).
In PowerShell, write `$HOME\.claude\skills\graph\scripts\gist.mjs` for the path:
PowerShell doesn't expand `~` in arguments to programs such as `node`.

## Without a shell (any MCP client)

Connect the client to GitHub's remote MCP server with only its gists toolset:

```
https://api.githubcopilot.com/mcp/x/gists
```

GitHub's server only signs clients in through OAuth apps GitHub itself has registered;
every other client sends a personal access token with the `gist` scope as a header.
Claude.ai (any individual plan, Free included; on a Team/Enterprise account only an
organization owner can add connectors; the connector then works in the phone app too): Customize →
Connectors → Add → Add custom connector, paste the URL, Continue, set the sign-in method
to **API key**, paste the token, send as **Authorization: Bearer**, Add. Claude Code
(the token stays in its user config):
`claude mcp add --transport http --scope user github-gists https://api.githubcopilot.com/mcp/x/gists --header "Authorization: Bearer <token>"`.
A coding agent with a shell can use the script above instead and keep the token in
`~/.graph-agent/config.json`.

Then:

1. `list_gists` — find the gist whose description is `Knowledge Graph Data` (the user
   may give you its id directly instead).
2. `get_gist` with that id — every graph is a `<name>.txt` file; `_graph_meta.json`
   holds each graph's display name, preferred lengths and budgets.
3. To change a graph: edit the text you read, then `update_gist` with `gist_id`,
   `filename: "<name>.txt"` and the **whole** new content. One call per graph. You
   don't need to touch `_graph_meta.json` — the app notices the file changed by itself.
4. A new graph is just a new `<name>.txt` file (`update_gist` creates it); the app
   picks it up on its next sync.

## Preferred lengths

`list` prints each graph's preferred item lengths, e.g. `title ≤ 40, note ≤ 200`
(characters; the app's defaults when the user hasn't set their own — they can per graph).
When you write or rewrite a graph, keep titles and notes within these by wording
things tightly — but never drop information to fit. If something genuinely needs
more room, go over the preference rather than lose content; if an item's content
is better split, add child items instead of one long note. Leave existing text
that's over the limit alone unless you're editing it anyway.

## Value tags and budgets

A number followed by a unit is a value of that unit: `#1.5h` hours (1h, 2.0h, 0.5h, 0.33h),
`#580kcal` calories, `#31g` grams, `#2.5L`, `#5km` — any unit works, and `#$50` is an amount
of money. Each unit is its own kind. An item's own value is what it costs; with no value of
its own it costs what its descendants add up to; with its own value AND children valued in
the same unit, its own value is the budget those children spend from. Give an item at most
one value of each kind, reuse the units the graph already uses (don't mix `kcal` and `cal`),
and put a shared budget on the parent rather than on every child. In the app, clicking a
value tag opens the budget panel for that kind: the page's items as shares of a pool,
game-style — the pool is the page item's own value, or at the top level the graph's budget.
`list` prints those budgets when set (e.g. `[budget 40h, $3000, 2000kcal]`); they live in
`_graph_meta.json` as `hours_budget` / `money_budget` (plain numbers) and, for any other
unit, `budgets: { "kcal": 2000 }` — all only set from the app. Ordinals (`#1st`, `#2nd`)
and bare numbers (`#3`) are ordinary tags, not values.

## Body-part tags

A tag naming a part of the body (`#knees`, `#lower-back`, `#shoulders`) puts the item on the
app's body view — an anatomical figure with the page's tagged items laid over it, one card
per part: head, neck, shoulders, chest & back, arms, hands, core, hips & glutes, legs,
calves & shins, feet. Tag with these names: head, neck, shoulders, chest, back, arms, hands,
core, abs, lower-back, hips, glutes, legs, quads, hamstrings, knees, calves, shins, feet,
full-body. Muscle names and common synonyms (shoulder, thighs, stomach, knee, lower_back)
work too. Tag exercises, injuries, pain, symptoms and stretches this way so they show up on
the figure.

## Markdown format (mirrors `frontend/src/api/localClient.ts` in the graph repo)

- Heading depth = nesting depth: `#` top level, `##` its children, `###` grandchildren, etc.
- Heading line: `#+ Title (date)? tags?`
  - a trailing `(YYYY-MM-DD)` = the item's date, e.g. `## Ship v2 (2026-07-15)`
  - trailing `#word` tokens = tags, e.g. `### Server #infra #urgent`
  - a repeating item names the weekdays it repeats on (same form as Google Calendar), on its own
    or after a start date: `## Gym (FREQ=WEEKLY;BYDAY=MO,WE,FR)`, `## Standup (2026-10-19 FREQ=WEEKLY;BYDAY=TU)`
  - both can appear together, date before tags: `## Ship v2 (2026-07-15) #launch`
  - special tags: `#favorite` (starred), `#$50` (an amount of money), `#1.5h` (hours), `#580kcal` / `#31g` (a value in any unit), `#@sara` (a person), `#knees` (a body part) — see the two sections above
- Non-heading lines right after a heading = free-text context/description for that item,
  verbatim (blank lines inside preserved).
- Item keys (used internally, not shown here) are derived from the title — don't worry
  about them, only edit the visible Markdown.

## Caveats

- **Whole-file writes.** Both ways replace a graph's entire text — always read first,
  edit, then write the full result back.
- **If the user edits the same graph in the app meanwhile**, the app keeps the newer of
  the two versions and offers the other one on that graph's page (a banner with a
  "use the other version" button); every earlier version can also be restored from the
  graph's History. Nothing is lost silently, but say so if you know the user is editing
  that graph right now.
- `write` (the script) also stamps `modified_at = now` in `_graph_meta.json`; an MCP
  write doesn't need to — the app syncs on its own and notices changed files.
- If `list`/`read`/`write` errors with "No gist found", the user hasn't connected sync
  in the app yet — that has to happen once from the app itself.
