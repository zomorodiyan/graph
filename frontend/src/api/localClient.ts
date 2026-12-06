// Offline client — all data lives in localStorage, no server required.

import { parseDays } from '../utils/recurrence'

export interface StructureItem {
  id?: string
  title?: string
  context?: string
  date?: string  // plain "YYYY-MM-DD", meaning whatever the user/agent wants (due, scheduled, logged) — no fraction, no rollup
  tags?: string[]  // short labels, cut across the tree independent of parent/child
  repeat?: string  // weekdays it repeats on, as an iCalendar RRULE: "FREQ=WEEKLY;BYDAY=MO,WE" (see utils/recurrence.ts) — repeating starts at date, if any
  children?: Record<string, StructureItem>
  [key: string]: unknown
}

export interface Structure {
  metadata: { title: string; description: string; version: string }
  structure: Record<string, StructureItem>
}

// Item keys double as path segments joined with "." (see getContainer/
// getParentAndKey below), so a key can never itself contain a literal "." —
// or any other character split('.') based path lookups don't expect — or
// every lookup/rename/delete on that item breaks silently. Strip down to
// [a-z0-9_] the same way for every title -> key conversion, whether typed by
// a person or produced by the agent.
export function slugify(title: string): string {
  return title.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '') || 'item'
}

export interface GraphInfo {
  name: string; display_name: string; path: string
  modified_at: string; size: number; description: string; version: string; icon: string
  // Preferred lengths, in characters, for this graph's item titles and
  // notes — targets an agent writing into the graph keeps to when it can
  // without dropping information (see agentClient.ts's length guidance and
  // the graph skill's SKILL.md). Absent means the app defaults
  // (LENGTH_DEFAULTS below); synced through _graph_meta.json like the
  // other display metadata.
  title_length?: number
  note_length?: number
  // Budgets for the graph's top level — the pool the budget panel (see
  // pages/graph/BudgetPanel.tsx) measures the root items' value tags
  // against: hours and money in their own fields, any other unit ("kcal",
  // "g") under its unit in `budgets`. Deeper pages take their pool from
  // the page item's own value tag instead. Synced like the lengths; absent
  // means no budget.
  hours_budget?: number
  money_budget?: number
  budgets?: Record<string, number>
}

export interface GraphUpdatePayload {
  display_name?: string; description?: string; icon?: string
  title_length?: number; note_length?: number
  hours_budget?: number; money_budget?: number
  budgets?: Record<string, number>
}

// Defaults for GraphInfo.title_length / note_length — a title that fits on
// one line of a phone-width card, and a note of a few sentences.
export const LENGTH_DEFAULTS = { title: 40, note: 200 } as const
export const LENGTH_LIMITS = { min: 10, max: 2000 } as const

export function lengthPrefs(g: Pick<GraphInfo, 'title_length' | 'note_length'> | undefined): { title: number; note: number } {
  return {
    title: g?.title_length ?? LENGTH_DEFAULTS.title,
    note: g?.note_length ?? LENGTH_DEFAULTS.note,
  }
}

export interface ItemResponse { path: string; name: string; data: StructureItem }

export interface UpdatePayload {
  name?: string; context?: string | ''
  date?: string | ''  // undefined=untouched, ''=cleared
  tags?: string[]  // undefined=untouched, []=cleared, non-empty=wholesale replace
  repeat?: string | ''  // undefined=untouched, ''=cleared
}

// ── Storage keys ────────────────────────────────────────────────────────────
const GRAPHS_LIST_KEY = 'offline_graphs'
const DELETED_KEY    = 'offline_deleted_graphs'
const dataKey  = (n: string) => `offline_graph_${n}`
const metaKey  = (n: string) => `offline_meta_${n}`
const GRAPH_ICONS = ['📊','🎯','📚','💼','🏠','🌟','🚀','💡','🎨','🔬']
const iconFor = (name: string) =>
  GRAPH_ICONS[name.split('').reduce((a, c) => a + c.charCodeAt(0), 0) % GRAPH_ICONS.length]

// ── Persistence helpers ──────────────────────────────────────────────────────
function getGraphNames(): string[] {
  try { return JSON.parse(localStorage.getItem(GRAPHS_LIST_KEY) ?? '[]') }
  catch { return [] }
}
function saveGraphNames(names: string[]) {
  localStorage.setItem(GRAPHS_LIST_KEY, JSON.stringify(names))
}

// Tombstones: track locally-deleted graphs so sync removes them from the Gist
export function getDeletedGraphs(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(DELETED_KEY) ?? '{}') }
  catch { return {} }
}
function recordDeletion(name: string) {
  const d = getDeletedGraphs()
  d[name] = new Date().toISOString()
  localStorage.setItem(DELETED_KEY, JSON.stringify(d))
}
export function clearDeletion(name: string) {
  const d = getDeletedGraphs()
  delete d[name]
  localStorage.setItem(DELETED_KEY, JSON.stringify(d))
}

function loadStructure(graphName = 'default'): Structure {
  try {
    const raw = localStorage.getItem(dataKey(graphName))
    if (raw) {
      return JSON.parse(raw)
    }
  } catch { /* fall through */ }
  return { metadata: { title: 'My Graph', description: '', version: '1.0' }, structure: {} }
}
function saveStructure(graphName: string, s: Structure) {
  localStorage.setItem(dataKey(graphName), JSON.stringify(s))
}

export function loadMeta(graphName: string): GraphInfo {
  try {
    const raw = localStorage.getItem(metaKey(graphName))
    if (raw) return JSON.parse(raw)
  } catch { /* fall through */ }
  return {
    name: graphName,
    display_name: graphName.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
    path: `structures/${graphName}.txt`,
    modified_at: new Date().toISOString(),
    size: 0,
    description: '',
    version: '1.0',
    icon: iconFor(graphName),
  }
}
function saveMeta(graphName: string, meta: GraphInfo) {
  localStorage.setItem(metaKey(graphName), JSON.stringify(meta))
}
// Local-change listeners: every edit made in the app (not a sync pull)
// notifies them with the graph's name, so sync can push soon after.
const changeListeners = new Set<(graphName: string) => void>()
export function onLocalChange(listener: (graphName: string) => void): () => void {
  changeListeners.add(listener)
  return () => { changeListeners.delete(listener) }
}
export function notifyLocalChange(graphName: string) {
  changeListeners.forEach(l => l(graphName))
}

function touchMeta(graphName: string) {
  const m = loadMeta(graphName)
  saveMeta(graphName, { ...m, modified_at: new Date().toISOString() })
  notifyLocalChange(graphName)
}

// ── ID / title injection (mirrors server behaviour) ──────────────────────────
function injectIds(items: Record<string, StructureItem>, parentId = '') {
  for (const [key, item] of Object.entries(items)) {
    item.id = parentId ? `${parentId}.${key}` : key
    if (!item.title) item.title = key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
    if (!item.children) item.children = {}
    injectIds(item.children, item.id)
  }
}

// ── Path navigation ──────────────────────────────────────────────────────────
function getContainer(structure: Record<string, StructureItem>, path: string): Record<string, StructureItem> | null {
  if (!path) return structure
  let cur = structure
  for (const key of path.split('.')) {
    const next = cur[key]
    if (!next) return null
    cur = next.children ?? (next as any)
  }
  return cur
}

function getParentAndKey(structure: Record<string, StructureItem>, path: string): { parent: Record<string, StructureItem>, key: string } | null {
  const parts = path.split('.')
  const key   = parts[parts.length - 1]
  const parent = parts.length === 1 ? structure : getContainer(structure, parts.slice(0, -1).join('.'))
  if (!parent) return null
  return { parent, key }
}

// ── Markdown-heading parser (mirrors serializeStructure) ──────────────────────
// Heading depth = nesting depth ("#" = top level, "##" = its children, ...).
// A heading line is `#+ Title (date)? tags?` — tags are the trailing "#word"
// tokens (stripped first since they're outermost), then a trailing "(YYYY-MM-DD)"
// is the date. Everything else is context text for the nearest heading above,
// verbatim (blank lines inside are preserved; only leading/trailing blank lines
// are trimmed).
function parseTagsSuffix(s: string): { rest: string; tags?: string[] } {
  const tags: string[] = []
  let rest = s
  let m: RegExpMatchArray | null
  while ((m = rest.match(/^(.*?)\s+#([$@]?[\w.-]+)$/))) {
    tags.unshift(m[2])
    rest = m[1]
  }
  return tags.length ? { rest, tags } : { rest: s }
}

// "(2026-10-16)", "(FREQ=WEEKLY;BYDAY=MO,WE)" for a repeating item, or both:
// "(2026-10-16 FREQ=WEEKLY;BYDAY=MO,WE)" — repeating from that date on.
function parseDateSuffix(s: string): { rest: string; date?: string; repeat?: string } {
  const m = s.match(/^(.*?)\s+\((?:(\d{4}-\d{2}-\d{2})|(\d{4}-\d{2}-\d{2})\s+(FREQ=[A-Z=;,]+)|(FREQ=[A-Z=;,]+))\)$/)
  if (!m) return { rest: s }
  const date = m[2] ?? m[3]
  const repeat = m[4] ?? m[5]
  if (repeat && !parseDays(repeat)) return { rest: s }
  return { rest: m[1], ...(date && { date }), ...(repeat && { repeat }) }
}

function dateSuffix(item: StructureItem): string {
  const parts = [item.date, item.repeat].filter(Boolean)
  return parts.length ? ` (${parts.join(' ')})` : ''
}

// The format reuses plain text for structural markers (a "#+ " heading, a
// trailing "#word" tag, a trailing "(YYYY-MM-DD)" date) — so title/context
// text that already happens to look like one of those markers would
// otherwise be silently reinterpreted as real structure on the next paste
// (e.g. a title literally ending in "#123", or a context line starting with
// "# 1 ..."). A backslash right before the ambiguous character escapes it —
// same trick Markdown itself uses for a literal "#" — reversed by
// unescapeMarker/unescapeContextLine below. Doesn't handle a title/context
// that already contains a literal backslash in that exact position (would
// need escaping backslashes themselves too), but that's rare enough not to
// be worth the extra complexity here.
function escapeTitleForSerialize(title: string): string {
  // Only the LAST trailing "#word" (if any) needs escaping: parseTagsSuffix
  // strips repeatedly from the end, so breaking just its first match (a
  // backslash where it requires plain whitespace before "#") stops it from
  // reaching anything earlier in the title too.
  let t = title.replace(/(\s)#([$@]?[\w.-]+)$/, '$1\\#$2')
  t = t.replace(/(\s)\((\d{4}-\d{2}-\d{2}|(?:\d{4}-\d{2}-\d{2}\s+)?FREQ=[A-Z=;,]+)\)$/, '$1\\($2)')
  return t
}

function unescapeMarker(s: string): string {
  return s.replace(/\\#/g, '#').replace(/\\\(/g, '(')
}

function escapeContextLine(line: string): string {
  return /^#+\s/.test(line) ? `\\${line}` : line
}

function unescapeContextLine(line: string): string {
  return /^\\#+\s/.test(line) ? line.slice(1) : line
}

function parseMarkdownStructure(text: string): Record<string, StructureItem> {
  const root: Record<string, StructureItem> = {}
  interface Frame { container: Record<string, StructureItem>; depth: number; item: StructureItem | null }
  const stack: Frame[] = [{ container: root, depth: 0, item: null }]
  let contextLines: string[] | null = null

  const flushContext = () => {
    const item = stack[stack.length - 1].item
    if (contextLines && item) {
      const text = contextLines.join('\n').trim()
      if (text) item.context = text
    }
    contextLines = null
  }

  // Normalize CRLF/CR (clipboard text on Windows, some editors) to LF — the
  // heading regex is "$"-anchored per line and "." doesn't consume "\r", so a
  // stray trailing "\r" would otherwise make every heading silently fail to match.
  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const headingMatch = rawLine.match(/^(#+)\s+(.*)$/)
    if (headingMatch) {
      flushContext()
      const depth = headingMatch[1].length
      const { rest: afterTags, tags } = parseTagsSuffix(headingMatch[2].trim())
      const { rest: rawTitle, date, repeat } = parseDateSuffix(afterTags)
      const title = unescapeMarker(rawTitle)

      while (stack.length > 1 && stack[stack.length - 1].depth >= depth) stack.pop()
      const frame = stack[stack.length - 1]

      const rawKey = slugify(title)
      let key = rawKey, n = 2
      while (key in frame.container) key = `${rawKey}_${n++}`

      const newItem: StructureItem = { title: title || 'Item', children: {} }
      if (date !== undefined) newItem.date = date
      if (repeat !== undefined) newItem.repeat = repeat
      if (tags !== undefined) newItem.tags = tags

      frame.container[key] = newItem
      stack.push({ container: newItem.children!, depth, item: newItem })
      contextLines = []
      continue
    }

    if (contextLines) contextLines.push(unescapeContextLine(rawLine))
  }
  flushContext()
  return root
}

// ── Structure serializer (mirrors parseMarkdownStructure) ─────────────────────
// `opts` trims the text for the Raw view's note button: notes: false drops
// the notes, meta: false the dates/repeats and tags. The full text (the
// default) is what copy, paste and sync use.
export interface SerializeOptions { notes?: boolean; meta?: boolean }

export function serializeStructure(items: Record<string, StructureItem>, depth = 1, opts: SerializeOptions = {}): string {
  const { notes = true, meta = true } = opts
  const hashes = '#'.repeat(depth)
  const blocks = Object.values(items).map(item => {
    const tagsSuffix = meta && item.tags && item.tags.length ? ` ${item.tags.map(t => `#${t}`).join(' ')}` : ''
    let block = `${hashes} ${escapeTitleForSerialize(item.title ?? '')}${meta ? dateSuffix(item) : ''}${tagsSuffix}\n`
    if (notes && item.context) block += `${item.context.split('\n').map(escapeContextLine).join('\n')}\n`
    if (item.children && Object.keys(item.children).length)
      block += serializeStructure(item.children, depth + 1, opts)
    return block
  })
  return blocks.join('\n')
}

// Serialize a single item (and its children) — used for single-item clipboard copy.
export function serializeItem(key: string, item: StructureItem, depth = 1, opts: SerializeOptions = {}): string {
  return serializeStructure({ [key]: item }, depth, opts)
}

// ── Agent-facing serializer (mirrors serializeStructure, never round-tripped) ─
// The agent only ever sees item titles here, never the normalized dot-key
// each tool call actually addresses items by — so every heading also carries
// its own absolute path in ⟨angle brackets⟩, which the agent is instructed to
// copy verbatim instead of reconstructing a path from the title (see
// agentClient.ts's SYSTEM_PREAMBLE). This is a separate text from
// serializeStructure/serializeItem above — those stay byte-identical to the
// human-facing Raw view / copy-paste / Gist format; this one is free to
// diverge since it's never parsed back or shown to the user.
function agentItemBlock(path: string, item: StructureItem, depth: number): string {
  const hashes = '#'.repeat(depth)
  const tagsSuffix = item.tags && item.tags.length ? ` ${item.tags.map(t => `#${t}`).join(' ')}` : ''
  let block = `${hashes} ${item.title}${dateSuffix(item)}${tagsSuffix} ⟨${path}⟩\n`
  if (item.context) block += `${item.context}\n`
  if (item.children && Object.keys(item.children).length) {
    block += Object.entries(item.children)
      .map(([key, child]) => agentItemBlock(`${path}.${key}`, child, depth + 1))
      .join('\n')
  }
  return block
}

export function serializeStructureForAgent(items: Record<string, StructureItem>, parentPath = '', depth = 1): string {
  return Object.entries(items)
    .map(([key, item]) => agentItemBlock(parentPath ? `${parentPath}.${key}` : key, item, depth))
    .join('\n')
}

// Single item (and its children) at a known absolute path — used for
// view_item's result and the "user is viewing X" system-prompt line.
export function serializeItemForAgent(path: string, item: StructureItem, depth = 1): string {
  return agentItemBlock(path, item, depth)
}

// ── Validation ───────────────────────────────────────────────────────────────
function validateDateValue(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Date must be YYYY-MM-DD format')
}

function validateTagsValue(tags: string[]) {
  for (const t of tags) {
    if (typeof t !== 'string' || !t.trim()) throw new Error('Tags cannot be empty')
    if (!/^[$@]?[\w.-]+$/.test(t)) throw new Error('Tags may only contain letters, numbers, underscore, dash, and dot (plus a leading $ or @)')
  }
}

function validateUpdatePayload(data: UpdatePayload) {
  if (data.date !== undefined && data.date !== '') validateDateValue(data.date)
  if (data.name !== undefined && !data.name.trim()) throw new Error('Name cannot be empty')
  if (data.context !== undefined && typeof data.context === 'string' && data.context.length > 10000) {
    throw new Error('Context too long (max 10000 chars)')
  }
  if (data.tags !== undefined) validateTagsValue(data.tags)
  if (data.repeat && !parseDays(data.repeat)) throw new Error('Repeat must look like FREQ=WEEKLY;BYDAY=MO,WE')
}

// ── Public API (same signatures as client.ts) ────────────────────────────────

export async function fetchStructure(graphName = 'default'): Promise<Structure> {
  const s = loadStructure(graphName)
  injectIds(s.structure)
  return s
}

export async function fetchGraphStructure(graphName: string): Promise<Structure> {
  return fetchStructure(graphName)
}

export async function fetchGraphs(): Promise<GraphInfo[]> {
  return getGraphNames().map(loadMeta)
}

export async function getItem(path: string, graphName = 'default'): Promise<ItemResponse> {
  const s = loadStructure(graphName)
  injectIds(s.structure)
  const pk = getParentAndKey(s.structure, path)
  if (!pk) throw new Error(`Item not found: ${path}`)
  return { path, name: pk.key, data: pk.parent[pk.key] }
}

export async function updateItem(path: string, data: UpdatePayload, graphName = 'default'): Promise<ItemResponse> {
  validateUpdatePayload(data)
  const s = loadStructure(graphName)
  const pk = getParentAndKey(s.structure, path)
  if (!pk) throw new Error(`Item not found: ${path}`)
  const { parent, key } = pk
  const item = { ...parent[key] }

  if (data.date !== undefined) {
    if (data.date === '') delete item.date
    else item.date = data.date
  }
  if (data.repeat !== undefined) {
    if (data.repeat === '') delete item.repeat
    else item.repeat = data.repeat
  }
  if (data.context !== undefined) {
    if (data.context === '') delete item.context
    else item.context = data.context
  }
  if (data.tags !== undefined) {
    if (data.tags.length === 0) delete item.tags
    else item.tags = data.tags
  }

  if (data.name !== undefined) {
    const newKey = slugify(data.name)
    item.title = data.name
    if (newKey !== key) {
      // Rename: rebuild parent preserving order
      const rebuilt: Record<string, StructureItem> = {}
      for (const k of Object.keys(parent)) rebuilt[k === key ? newKey : k] = k === key ? item : parent[k]
      Object.keys(parent).forEach(k => delete parent[k])
      Object.assign(parent, rebuilt)
      saveStructure(graphName, s)
      touchMeta(graphName)
      return { path: path.replace(new RegExp(`\\.?${key}$`), (m) => m.replace(key, newKey)), name: newKey, data: item }
    }
  }

  parent[key] = item
  saveStructure(graphName, s)
  touchMeta(graphName)
  return { path, name: key, data: item }
}

export async function createItem(parentPath: string, data: UpdatePayload, graphName = 'default'): Promise<ItemResponse> {
  validateUpdatePayload(data)
  if (!data.name) throw new Error('Name is required')
  const s = loadStructure(graphName)
  const container = parentPath ? getContainer(s.structure, parentPath) : s.structure
  if (!container) throw new Error(`Parent not found: ${parentPath}`)

  // Suffix duplicate keys (like paste does) instead of overwriting an existing item
  const baseKey = slugify(data.name)
  let key = baseKey, n = 2
  while (key in container) key = `${baseKey}_${n++}`
  const item: StructureItem = {
    title: data.name,
    children: {},
    ...(data.date !== undefined && data.date !== '' && { date: data.date }),
    ...(data.repeat && { repeat: data.repeat }),
    ...(data.context && { context: data.context }),
    ...(data.tags !== undefined && data.tags.length > 0 && { tags: data.tags }),
  }
  container[key] = item
  saveStructure(graphName, s)
  touchMeta(graphName)
  const path = parentPath ? `${parentPath}.${key}` : key
  return { path, name: key, data: item }
}

export async function deleteItem(path: string, graphName = 'default'): Promise<void> {
  const s = loadStructure(graphName)
  const pk = getParentAndKey(s.structure, path)
  if (!pk) throw new Error(`Item not found: ${path}`)
  delete pk.parent[pk.key]
  saveStructure(graphName, s)
  touchMeta(graphName)
}

export async function pasteItems(
  parentPath: string, content: string, graphName = 'default'
): Promise<{ success: boolean; added: string[] }> {
  const s = loadStructure(graphName)
  const container = parentPath ? getContainer(s.structure, parentPath) : s.structure
  if (!container) throw new Error(`Parent not found: ${parentPath}`)

  const parsed = parseMarkdownStructure(content)
  const added: string[] = []

  for (const [key, item] of Object.entries(parsed)) {
    let finalKey = key, n = 2
    while (finalKey in container) finalKey = `${key}_${n++}`
    container[finalKey] = item
    added.push(parentPath ? `${parentPath}.${finalKey}` : finalKey)
  }

  if (added.length === 0) throw new Error('No items could be parsed from clipboard')
  saveStructure(graphName, s)
  touchMeta(graphName)
  return { success: true, added }
}

// Move an item to a specific position within a (possibly different) parent's
// children — the general case behind drag-and-drop "before"-zone drops.
// targetIndex is the drop target's index in the pre-removal order of ITS OWN
// parent's children (the UI's "insert before this row" semantics); same-
// parent moves (a plain reorder) need that shifted back by one once the
// dragged item is removed from ahead of it, same as the old reorderItem did
// — cross-parent moves need no such adjustment, since the dragged item was
// never part of the target list to begin with. Deduping the key on a
// cross-parent move mirrors moveItemToParent below.
export async function moveItemToPosition(path: string, newParentPath: string, targetIndex: number, graphName = 'default'): Promise<{ success: boolean; message: string }> {
  const s = loadStructure(graphName)
  const pk = getParentAndKey(s.structure, path)
  if (!pk) throw new Error(`Item not found: ${path}`)
  if (path === newParentPath || newParentPath.startsWith(`${path}.`)) {
    throw new Error('Cannot move an item into itself or its own descendant')
  }

  const container = getContainer(s.structure, newParentPath)
  if (!container) throw new Error(`Parent not found: ${newParentPath}`)

  const sameParent = container === pk.parent
  const item = pk.parent[pk.key]
  const oldIndex = Object.keys(pk.parent).indexOf(pk.key)
  delete pk.parent[pk.key]

  let key = pk.key
  if (!sameParent) {
    let n = 2
    while (key in container) key = `${pk.key}_${n++}`
  }

  const adjustedTargetIndex = sameParent && oldIndex !== -1 && oldIndex < targetIndex ? targetIndex - 1 : targetIndex
  const keys = Object.keys(container)
  const safeIndex = Math.max(0, Math.min(adjustedTargetIndex, keys.length))
  keys.splice(safeIndex, 0, key)
  const rebuilt: Record<string, StructureItem> = {}
  for (const k of keys) rebuilt[k] = k === key ? item : container[k]
  Object.keys(container).forEach(k => delete container[k])
  Object.assign(container, rebuilt)

  saveStructure(graphName, s)
  touchMeta(graphName)
  return { success: true, message: 'Moved' }
}

// Move an item to become the last child of a different parent (drag-to-nest).
// Unlike moveItemToPosition (a specific index) this always appends — used
// when a drop lands on an item's body rather than the gap between rows.
export async function moveItemToParent(path: string, newParentPath: string, graphName = 'default'): Promise<{ success: boolean; message: string }> {
  const s = loadStructure(graphName)
  const pk = getParentAndKey(s.structure, path)
  if (!pk) throw new Error(`Item not found: ${path}`)
  if (path === newParentPath || newParentPath.startsWith(`${path}.`)) {
    throw new Error('Cannot move an item into itself or its own descendant')
  }

  const container = getContainer(s.structure, newParentPath)
  if (!container) throw new Error(`Parent not found: ${newParentPath}`)

  const item = pk.parent[pk.key]
  delete pk.parent[pk.key]

  let key = pk.key, n = 2
  while (key in container) key = `${pk.key}_${n++}`
  container[key] = item

  saveStructure(graphName, s)
  touchMeta(graphName)
  return { success: true, message: 'Moved' }
}

export async function fetchStructureText(graphName = 'default'): Promise<string> {
  const s = loadStructure(graphName)
  return serializeStructure(s.structure)
}

export async function createGraph(name: string, description = '', initialContent?: string | null): Promise<GraphInfo> {
  const names = getGraphNames()
  if (names.includes(name)) throw new Error(`Graph "${name}" already exists`)
  names.push(name)
  saveGraphNames(names)

  let structure: Record<string, StructureItem> = {}
  if (initialContent?.trim()) {
    structure = parseMarkdownStructure(initialContent)
  }
  saveStructure(name, { metadata: { title: name, description, version: '1.0' }, structure })

  const meta: GraphInfo = {
    name,
    display_name: name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
    path: `structures/${name}.txt`,
    modified_at: new Date().toISOString(),
    size: 0,
    description,
    version: '1.0',
    icon: iconFor(name),
  }
  saveMeta(name, meta)
  notifyLocalChange(name)
  return meta
}

export async function deleteGraph(name: string): Promise<void> {
  const names = getGraphNames().filter(n => n !== name)
  saveGraphNames(names)
  localStorage.removeItem(dataKey(name))
  localStorage.removeItem(metaKey(name))
  recordDeletion(name)
  notifyLocalChange(name)
}

export async function updateGraph(name: string, data: GraphUpdatePayload): Promise<GraphInfo> {
  const meta = loadMeta(name)
  const updated = { ...meta, ...data, modified_at: new Date().toISOString() }
  saveMeta(name, updated)
  notifyLocalChange(name)
  return updated
}

// ── Parse structure body text (used by Gist sync pull) ───────────────────────
export function parseStructureText(text: string): Record<string, StructureItem> {
  return parseMarkdownStructure(text)
}

// ── Bulk import: replace a graph's full structure (used by sync pull) ─────────
export async function importStructure(
  graphName: string,
  structure: Structure,
  meta: Partial<GraphInfo> = {},
): Promise<void> {
  const names = getGraphNames()
  if (!names.includes(graphName)) {
    names.push(graphName)
    saveGraphNames(names)
  }
  saveStructure(graphName, structure)
  const existing = loadMeta(graphName)
  saveMeta(graphName, {
    ...existing,
    ...meta,
    name: graphName,
    modified_at: meta.modified_at ?? new Date().toISOString(),
  })
}
