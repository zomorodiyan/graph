# Graph Memory

A personal graph of notes, plans and lists that runs entirely in your browser — no server, no subscription, no cost.

**[Open the app →](https://zomorodiyan.github.io/graph/)**

---

## What it does

Organize anything as a hierarchy of named nodes. Each node can have a note, a date, and tags. Navigate by drilling down through levels.

## Views from tags

Tags do more than label. Clicking one on an item opens a panel under the page:

- **Search** — an ordinary tag pulls its items into the search panel.
- **Budget** — a value tag opens the budget view: the page's items as shares of a pool, like skill points in a game. A value tag is a number with a unit: `2h` or `0.5h` for hours, `$50` for money, and any other unit you like (`580kcal`, `31g`, `2.5L`, `5km`), each unit its own kind with its own panel. The pool is the page item's own value (or, at the top of a graph, a budget you set on the panel); each row has a bar and +/- buttons that hand out tokens (half hours, or round amounts) by editing the tags. A branch with no value of its own adds up its children; one with its own value is a budget its children spend from. The search panel groups each unit's items (`money`, `schedule`, `kcal`…) and totals them.
- **Body** — a tag naming a body part (`knees`, `lower-back`, `shoulders`, …) opens the body view: an anatomical figure with the page's tagged items laid over it as cards, one per part. The figure stands on a phone, with the cards down the body, and lies down on a wide screen, with the cards along it. Tap a part of the figure to select it.

## AI chat (optional)

The chat panel can read, edit and add items in the open graph. Pick what answers it from the Keys panel:

- **Claude** with your own Anthropic API key — Opus, Sonnet or Haiku, plus an effort level, so cheap tasks don't cost Opus money. The panel shows a running cost estimate.
- **Other / free** — any OpenAI-compatible endpoint the browser can call directly: OpenRouter's free models, Groq's or Google Gemini's free tiers, or a local Ollama (e.g. Qwen). Nothing is routed through a server.

**Voice mode:** tap the microphone to talk instead of typing. It listens, sends what you said, reads the reply aloud and listens again, until you tap it off. Uses the browser's built-in speech recognition and synthesis (Chrome, Edge, Safari), so it's free.

**Preferred lengths:** each graph can set a preferred title and note length (edit the graph on the home page → Lengths). Agents, in-app or external, aim for those without dropping information.

## Sync (optional)

Your data lives in your browser. To back it up or use it across devices, connect with a GitHub token:

1. Generate a token at [github.com/settings/tokens](https://github.com/settings/tokens/new?scopes=gist&description=Graph+Memory+Sync) — tick **gist** only
2. Tap the sync mark (**↻**) in the app's bar and paste the token
3. That's it — your graphs sync to a private Gist only you can see

Same token on any device → same data. Save your token somewhere safe — you'll need to paste it on each new browser or device to connect them to the same graphs. No account creation, no third-party service.

From then on sync runs by itself: when the app opens or comes back to the front, a moment after each edit, when the network returns, and every minute while it's open. The mark in the bar shows the state — ✓ up to date, • changes on their way, ↻ syncing, ⊘ offline, ! failed — and taps to sync right now. Inside a graph it only appears while there is something to say.

The app also notices when a graph's file on the Gist changed in a way that didn't come from the app (an agent, or an edit on github.com) and pulls it. If the same graph changed both here and on the Gist between two syncs, the newer version is kept and a banner on that graph offers the other one with a single tap. Every version the Gist has seen can be restored from the graph's **History** (home page → edit the graph → History), and a restore can be undone from the same banner.

## Agents (optional)

Any AI agent can read and edit the same graphs through your Gist. Long-press the sync mark for the **Agent access** guide:

- **Without a shell** (Claude.ai, a phone, any MCP client): add GitHub's own hosted MCP server, gists toolset — `https://api.githubcopilot.com/mcp/x/gists` — as a connector, and point the agent at the skill the app serves at [`/agent/SKILL.md`](https://zomorodiyan.github.io/graph/agent/SKILL.md). It explains the text format and how to write a graph back in one call.
- **With a shell** (Claude Code and the like): the same skill plus a small Node script (`/agent/gist.mjs`) that lists, reads and writes graphs with your token kept in a local config file.

## Free

| Thing | Cost |
|-------|------|
| App hosting | GitHub Pages — free |
| Data storage | GitHub Gist — free |
| Sync | GitHub API — free |

## Tech

React + TypeScript, with React Query for data and React Router for navigation. Deployed as a PWA to GitHub Pages via GitHub Actions on every push to `main`.

The body view's figure uses the muscle shapes from [react-native-body-highlighter](https://github.com/HichamELBSI/react-native-body-highlighter) (MIT, ELABBASSI Hicham).
