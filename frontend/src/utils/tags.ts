import { StructureItem } from '../api/localClient'
import { daysUntil } from './dates'
import { effectiveDate, parseDays } from './recurrence'

// The built-in tag behind the star button (see InlineItemEditor and
// GraphView's selection toolbar) — an ordinary tag in storage and in the
// text format ("#favorite"), just rendered as a star and listed first.
export const FAVORITE_TAG = 'favorite'

// Stable hash → one of 6 fixed tag palette slots (see .tag-0..5 in App.css) —
// same tag text always lands on the same color, independent of item/render order.
const TAG_PALETTE_SIZE = 6
export function tagColorIndex(tag: string): number {
  let hash = 0
  for (let i = 0; i < tag.length; i++) hash = (hash * 31 + tag.charCodeAt(i)) >>> 0
  return hash % TAG_PALETTE_SIZE
}

// Value tags: a number with a unit — "1.5h" is hours, "$50" money, and any
// other unit works the same way: "580kcal", "31g", "2.5L", "5km", "30min".
// The unit is the letters after the number (or "$" before it); each unit is
// its own kind, with its own budget panel and search group. Ordinary tags in
// storage, but grouped under one auto tag per kind (below) instead of being
// listed one by one. Hours and money are the two kinds with icons and their
// own graph-level budget fields; every other kind is just its unit text.
const MONEY_RE = /^\$(\d+(?:\.\d+)?)$/
const UNIT_RE = /^(\d+(?:\.\d+)?)([A-Za-z]+)$/
// "1st", "2nd", "3rd", "4th"… are ordinals, not values.
const ORDINAL_RE = /^\d+(?:st|nd|rd|th)$/
export function isValueTag(tag: string): boolean {
  return valueOf(tag) !== null
}

// Bare-number tags ("1", "3.5") mean little on their own, so they're kept
// out of tag lists too (still shown on their items).
const NUMBER_RE = /^\d+(?:\.\d+)?$/

// Person tags: "@sara". Unlike value tags each one is meaningful on its own,
// so they're listed individually too — and also grouped under "people".
export function isPersonTag(tag: string): boolean {
  return tag.startsWith('@')
}

// Auto tags — never stored, derived from each item's date and value tags on
// every render. The "~" can't appear in a user tag (see validateTagsValue),
// so they can't collide with real ones. The date ranges count days from
// today: 3days/7days/30days are nested (each includes the shorter ones),
// long-term is everything later, history everything past. Besides the fixed
// ones listed here, each value kind has its own group: "~money" and
// "~schedule" (hours) by name, any other unit as "~<unit>" ("~kcal").
const AUTO_TAG_LABELS: Record<string, string> = {
  '~today': 'Today',
  '~3days': '3days',
  '~7days': '7days',
  '~30days': '30days',
  '~longterm': 'long-term',
  '~history': 'history',
  '~money': 'money',
  '~schedule': 'schedule',
  '~people': 'people',
  '~routine': 'routine',
}
export const AUTO_TAGS = Object.keys(AUTO_TAG_LABELS)

export function tagLabel(tag: string): string {
  return AUTO_TAG_LABELS[tag] ?? (tag.startsWith('~') ? tag.slice(1) : tag)
}

// Whether a tag is one of the auto tags (fixed or a value kind's group).
export function isAutoTag(tag: string): boolean {
  return tag.startsWith('~')
}

// A value kind's search group ("~money", "~schedule", "~kcal").
export function kindGroup(kind: ValueKind): string {
  return kind === 'money' ? '~money' : kind === 'hours' ? '~schedule' : `~${kind}`
}

// Which search group a value tag stands for when typed or picked in the
// search panel (see SearchPanel.tsx) — clicking one on an item opens the
// budget panel instead (see GraphView's handleTagClick).
export function tagTarget(tag: string): string {
  const v = valueOf(tag)
  return v ? kindGroup(v.kind) : tag
}

// A kind of value (see BudgetPanel.tsx): "hours" for "1.5h", "money" for
// "$50", otherwise the unit itself ("kcal" for "580kcal", "g" for "31g").
// An item's own value is what it costs, or, when its children carry values
// too, the budget they spend from (see utils/budget.ts).
export type ValueKind = string

export function valueOf(tag: string): { kind: ValueKind; amount: number } | null {
  const m = tag.match(MONEY_RE)
  if (m) return { kind: 'money', amount: Number(m[1]) }
  if (ORDINAL_RE.test(tag)) return null
  const u = tag.match(UNIT_RE)
  if (u) return { kind: u[2] === 'h' ? 'hours' : u[2], amount: Number(u[1]) }
  return null
}

// How a kind is named to the user: "hours", "money", or its unit.
export function kindLabel(kind: ValueKind): string {
  return kind
}

// An item's own value of one kind — its first such tag — or null.
export function itemValue(item: StructureItem, kind: ValueKind): number | null {
  for (const t of item.tags ?? []) {
    const v = valueOf(t)
    if (v && v.kind === kind) return v.amount
  }
  return null
}

// Amounts without float noise: 1.5, 2, 0.33.
export function formatAmount(n: number): string {
  return String(+n.toFixed(2))
}

// "$20" / "1.5h" / "580kcal" — the display form and the tag text are the same.
export function formatValue(kind: ValueKind, n: number): string {
  return kind === 'money' ? `$${formatAmount(n)}` : `${formatAmount(n)}${kind === 'hours' ? 'h' : kind}`
}

// The tags with this kind's value set to `amount`: the existing tag is
// replaced where it sits (any extra ones of the kind dropped), a new one
// goes last; null (or 0) removes it.
export function withValue(tags: string[] | undefined, kind: ValueKind, amount: number | null): string[] {
  const out: string[] = []
  let placed = false
  for (const t of tags ?? []) {
    if (valueOf(t)?.kind === kind) {
      if (amount && !placed) {
        out.push(formatValue(kind, amount))
        placed = true
      }
      continue
    }
    out.push(t)
  }
  if (amount && !placed) out.push(formatValue(kind, amount))
  return out
}

function autoTagsFor(item: StructureItem): string[] {
  const out: string[] = []
  // A repeating item counts by its next occurrence (see effectiveDate), so
  // a weekly meeting stays in Today/7days instead of falling into history.
  const date = effectiveDate(item)
  if (date) {
    const days = daysUntil(date)
    if (days < 0) out.push('~history')
    else {
      if (days === 0) out.push('~today')
      if (days <= 2) out.push('~3days')
      if (days <= 6) out.push('~7days')
      if (days <= 29) out.push('~30days')
      else out.push('~longterm')
    }
  }
  for (const t of item.tags ?? []) {
    const v = valueOf(t)
    if (v && !out.includes(kindGroup(v.kind))) out.push(kindGroup(v.kind))
  }
  if (item.tags?.some(isPersonTag)) out.push('~people')
  if (item.repeat && parseDays(item.repeat)) out.push('~routine')
  return out
}

// An item's real tags plus whichever auto tags apply to it.
function tagsOf(item: StructureItem): string[] {
  return [...(item.tags ?? []), ...autoTagsFor(item)]
}

// How many items carry each tag (auto tags included), across one or more
// graphs' item trees.
export function countTags(trees: Record<string, StructureItem>[]): Map<string, number> {
  const counts = new Map<string, number>()
  const walk = (items: Record<string, StructureItem>) => {
    for (const item of Object.values(items)) {
      for (const tag of tagsOf(item)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
      if (item.children) walk(item.children)
    }
  }
  trees.forEach(walk)
  return counts
}

// The tags worth listing: favorite first, then the auto tags in their fixed
// order, then the other value kinds' groups, then people, then the rest —
// each group by most-used, then alphabetically. Value tags are left out —
// their kind's group stands in for them — and so are bare numbers.
export function sortTags(counts: Map<string, number>): string[] {
  const rank = (tag: string) =>
    tag === FAVORITE_TAG ? -1
      : AUTO_TAGS.includes(tag) ? AUTO_TAGS.indexOf(tag)
      : isAutoTag(tag) ? AUTO_TAGS.length
      : isPersonTag(tag) ? AUTO_TAGS.length + 1
      : AUTO_TAGS.length + 2
  return [...counts]
    .filter(([tag]) => !isValueTag(tag) && !NUMBER_RE.test(tag))
    .sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag)
}

// Whether an item carries any of `tags` (auto tags included).
export function hasAnyTag(item: StructureItem, tags: string[]): boolean {
  const itemTags = tagsOf(item)
  return tags.some(t => itemTags.includes(t))
}

// Plain-text search: `text` (lowercase) appears in the title or the note.
export function matchesText(item: StructureItem, text: string): boolean {
  return (item.title ?? '').toLowerCase().includes(text) || (item.context ?? '').toLowerCase().includes(text)
}

// A graph's tree filtered down to the items that `match`, keeping their
// connections: each match hangs under its nearest MATCHING ancestor
// (non-matching ones in between are skipped over), so a filter every item
// passes reproduces the normal tree. Items keep all their own fields (tags
// included), since results are edited in place. Keys are synthetic (siblings
// here can come from different real parents, so real keys could collide) —
// realPaths maps each rendered path back; keyPrefix keeps keys unique when
// several graphs' results render side by side. Also totals the matches'
// value tags per kind (`totals`, in the order the kinds first appear).
// `realBase` is the path of `tree`'s parent when the tree is a subtree (a
// page's children), so realPaths stay absolute.
export function filterTree(tree: Record<string, StructureItem>, match: (item: StructureItem) => boolean, keyPrefix = 't', realBase = '') {
  const realPaths = new Map<string, string>()
  let count = 0
  const totals = new Map<ValueKind, number>()
  const build = (items: Record<string, StructureItem>, realBase: string, viewBase: string) => {
    const out: Record<string, StructureItem> = {}
    for (const [key, item] of Object.entries(items)) {
      const realPath = realBase ? `${realBase}.${key}` : key
      if (match(item)) {
        const viewKey = `${keyPrefix}${count++}`
        const viewPath = viewBase ? `${viewBase}.${viewKey}` : viewKey
        realPaths.set(viewPath, realPath)
        for (const t of item.tags ?? []) {
          const v = valueOf(t)
          if (v) totals.set(v.kind, (totals.get(v.kind) ?? 0) + v.amount)
        }
        out[viewKey] = {
          ...item,
          children: item.children ? build(item.children, realPath, viewPath) : {},
        }
      } else if (item.children) {
        Object.assign(out, build(item.children, realPath, viewBase))
      }
    }
    return out
  }
  const items = build(tree, realBase, '')
  return { items, realPaths, count, totals }
}
