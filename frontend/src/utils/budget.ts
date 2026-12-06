import { GraphInfo, GraphUpdatePayload, StructureItem } from '../api/localClient'
import { ValueKind, itemValue, valueOf } from './tags'

// The budget panel's model (see pages/graph/BudgetPanel.tsx): a page's
// items as spending out of a pool, game-style — a certain number of hours
// (or dollars, or calories…) to hand out, each item holding some of them.
//
// Values come from value tags ("1.5h", "$50", "580kcal"; see utils/tags.ts
// for the rule). An item's own value is what
// it costs. When it has none, it costs whatever its descendants add up to
// (a rolled-up branch). When it has one AND its children carry values too,
// its own value is the budget those children spend from — "allocated" is
// what they've taken of it, and the item still counts as its own value
// toward the level above. The same rule makes the page item itself the pool
// for the page: its own value is what its children share.
export interface BudgetNode {
  path: string
  title: string
  own: number | null
  allocated: number
  total: number
  children: BudgetNode[]
  // Nothing valued here or underneath.
  empty: boolean
}

export function buildBudget(items: Record<string, StructureItem>, parentPath: string, kind: ValueKind): BudgetNode[] {
  return Object.entries(items).map(([key, item]) => {
    const path = parentPath ? `${parentPath}.${key}` : key
    const children = buildBudget(item.children ?? {}, path, kind)
    const own = itemValue(item, kind)
    const allocated = children.reduce((sum, c) => sum + c.total, 0)
    const total = own ?? allocated
    return { path, title: item.title ?? key, own, allocated, total, children, empty: own === null && allocated === 0 }
  })
}

// The kinds of value carried anywhere in the tree: hours and money first
// (when present), then any other unit in the order it first appears.
export function valueKinds(items: Record<string, StructureItem>): ValueKind[] {
  const found: ValueKind[] = []
  const walk = (items: Record<string, StructureItem>) => {
    for (const item of Object.values(items)) {
      for (const t of item.tags ?? []) {
        const v = valueOf(t)
        if (v && !found.includes(v.kind)) found.push(v.kind)
      }
      if (item.children) walk(item.children)
    }
  }
  walk(items)
  const fixed = ['hours', 'money'].filter(k => found.includes(k))
  return [...fixed, ...found.filter(k => !fixed.includes(k))]
}

// One token — what the +/- buttons move by: half hours, or a round amount
// sized to the pool (or, without one, to what's spent) — the same scale for
// money and any other unit, with a half step for small pools (2.5L of water).
export function stepFor(kind: ValueKind, scale: number): number {
  if (kind === 'hours') return 0.5
  if (kind !== 'money' && scale < 10) return 0.5
  if (scale < 50) return 1
  if (scale < 200) return 5
  if (scale < 1000) return 10
  if (scale < 5000) return 50
  return 100
}

// The pool at the root of a graph, where there is no page item to carry a
// value tag: a per-graph budget in the graph's metadata (see GraphInfo in
// localClient.ts) — hours_budget / money_budget for the two named kinds,
// budgets[unit] for every other unit.
export function rootBudget(graph: GraphInfo | undefined, kind: ValueKind): number | null {
  if (!graph) return null
  if (kind === 'hours') return graph.hours_budget ?? null
  if (kind === 'money') return graph.money_budget ?? null
  return graph.budgets?.[kind] ?? null
}

// The metadata update that sets (or, with null, clears) a root budget.
export function rootBudgetUpdate(graph: GraphInfo | undefined, kind: ValueKind, amount: number | null): GraphUpdatePayload {
  if (kind === 'hours') return { hours_budget: amount ?? undefined }
  if (kind === 'money') return { money_budget: amount ?? undefined }
  const budgets = { ...(graph?.budgets ?? {}) }
  if (amount === null) delete budgets[kind]
  else budgets[kind] = amount
  return { budgets: Object.keys(budgets).length ? budgets : undefined }
}
