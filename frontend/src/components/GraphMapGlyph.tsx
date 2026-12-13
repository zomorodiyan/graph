import { CSSProperties, useMemo } from 'react'
import { StructureItem } from '@api'
import { graphMapGlyph } from '../utils/graphMap'

// A tiny, single-colour map of the page: its items, their sub-items and the
// sub-sub-items under those, whatever depth the page itself is showing (see
// utils/graphMap.ts for how it is drawn). `keys` gives the items' order. The
// drawing's size follows its content at a fixed scale (--map-unit in
// App.css), so a small page is a small glyph.
export default function GraphMapGlyph({ items, keys }: { items: Record<string, StructureItem>; keys: string[] }) {
  // Only the counts matter, so the drawing is rebuilt only when they change.
  const shape = keys.map(key =>
    Object.values(items[key]?.children ?? {}).map(sub => Object.keys(sub.children ?? {}).length).join(','),
  ).join(';')
  const { glyph, label } = useMemo(() => {
    const counts = keys.length ? shape.split(';').map(subs => (subs ? subs.split(',').map(Number) : [])) : []
    const subItems = counts.reduce((n, subs) => n + subs.length, 0)
    const subSubItems = counts.reduce((n, subs) => n + subs.reduce((a, b) => a + b, 0), 0)
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
    return {
      glyph: graphMapGlyph(counts),
      label: `Map of this page: ${plural(counts.length, 'item')}, ${plural(subItems, 'sub-item')}, ${plural(subSubItems, 'sub-sub-item')}`,
    }
  }, [shape, keys.length])
  if (!glyph) return null
  const { box } = glyph
  return (
    <svg
      className="graph-map"
      viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
      style={{ '--map-w': box.width, '--map-h': box.height } as CSSProperties}
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      <g fill="none" stroke="currentColor" strokeWidth={glyph.lineWidth} strokeLinecap="round" strokeLinejoin="round">
        {glyph.lines.map((l, i) => <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />)}
        {glyph.forks.map((d, i) => <path key={i} d={d} />)}
        {glyph.hollows.map((d, i) => <path key={`h${i}`} d={d} strokeWidth={glyph.hollowWidth} />)}
        {glyph.rings.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r={c.r} strokeWidth={c.width} />)}
        {glyph.beads.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r={c.r} fill="currentColor" stroke="none" />)}
      </g>
    </svg>
  )
}
