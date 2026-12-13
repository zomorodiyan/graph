// Geometry of the graph map glyph (see components/GraphMapGlyph.tsx): a tiny
// picture of the three levels on the current page.
//
// It grows upward from a baseline, like a row of small trees:
//   - items run left to right, in the page's order
//   - each item is a stem that rises and forks into one line per sub-item
//   - sub-sub-items are beads on the thread that rises on from a sub-item, and
//     five of them are drawn as one ring, so 13 is two rings and three beads
//   - with more rows than fit, the rows move closer and the lines and beads
//     get finer, so the drawing never spans more than SPAN units across
//   - once the rows are too close for beads to sit side by side, every other
//     string starts half a step higher, so the beads slot between each other

export interface MapGlyph {
  /** The area the drawing fills, in its own units: the SVG's viewBox. */
  box: { x: number; y: number; width: number; height: number }
  lineWidth: number
  /** Straight segments: stems, and the threads under the beads. */
  lines: { x1: number; y1: number; x2: number; y2: number }[]
  /** Curved links from a stem's top to a sub-item, as SVG path data. */
  forks: string[]
  /** One sub-sub-item each. */
  beads: { x: number; y: number; r: number }[]
  /** Five sub-sub-items each. */
  rings: { x: number; y: number; r: number; width: number }[]
}

const SPAN = 116            // the most a drawing spans across, and about the most it rises
const PITCH = SPAN / 20.5   // normal distance between sub-item rows
const PAD = 1               // room round the drawing, so edges are not clipped
// How far up from the baseline each part sits:
const STEM = 10             // where every stem starts
const FORK = 32             // where a stem forks
const SUB = 62              // where a sub-item's line ends and its thread begins
const FIRST = 8.5           // from SUB to the first bead
const STEP = 8.5            // bead to bead, when there is room
const HALF = STEP / 2       // how much higher a staggered string starts
const BEAD = 2.4            // bead radius at normal pitch
const PER_RING = 5

const round = (n: number) => Math.round(n * 10) / 10

/**
 * `items` lists the page's items in order; each is the list of its sub-items,
 * given as how many sub-sub-items that sub-item has. Returns null for an
 * empty page.
 */
export function graphMapGlyph(items: number[][]): MapGlyph | null {
  if (!items.length) return null
  // An item takes one row per sub-item, and at least two so that items with
  // few or no sub-items still stand apart from their neighbours.
  const heights = items.map(subs => Math.max(2, subs.length))
  const rows = heights.reduce((a, h) => a + h, 0) + 0.5 * (items.length - 1)
  // A small graph opens up to 1.5x the normal pitch and no further: it stays
  // a small glyph instead of stretching to fill the box.
  const pitch = Math.min(SPAN / rows, 1.5 * PITCH)
  const scale = Math.min(1.25, pitch / PITCH)
  const lineWidth = Math.max(0.45, 1.5 * scale)
  const tight = pitch < 2 * BEAD + 0.5
  const bead = Math.max(0.5, tight
    ? Math.min(BEAD, pitch - lineWidth / 2 - 0.2, (Math.hypot(HALF, pitch) - 0.5) / 2)
    : BEAD * scale)
  const ringMax = Math.min(
    bead * 1.2,
    pitch - lineWidth / 2 - 0.1,
    tight ? (Math.hypot(HALF, pitch) - 0.4) / 2 : pitch / 2 - 0.15,
  )

  const glyph: MapGlyph = {
    box: { x: 0, y: 0, width: 0, height: 0 },
    lineWidth: round(lineWidth), lines: [], forks: [], beads: [], rings: [],
  }
  // Everything below is placed by `depth` (how far up from the baseline) and
  // `across` (how far along it, left to right). On the page that is the point
  // (across, -depth), since y grows downward.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  const cover = (depth: number, across: number, r: number) => {
    minX = Math.min(minX, across - r); maxX = Math.max(maxX, across + r)
    minY = Math.min(minY, -depth - r); maxY = Math.max(maxY, -depth + r)
  }
  const segment = (across: number, from: number, to: number) => {
    glyph.lines.push({ x1: round(across), y1: round(-from), x2: round(across), y2: round(-to) })
    cover(from, across, lineWidth / 2); cover(to, across, lineWidth / 2)
  }

  const mid = (FORK + SUB) / 2
  let left = 0
  // Counts sub-items along the whole glyph, so the stagger carries on from
  // one item to the next.
  let row = 0
  items.forEach((subs, i) => {
    const stemAt = left + (heights[i] * pitch) / 2
    segment(stemAt, STEM, FORK)
    subs.forEach((count, j) => {
      const across = left + ((heights[i] - subs.length) / 2 + j + 0.5) * pitch
      glyph.forks.push(`M${round(stemAt)} ${round(-FORK)}C${round(stemAt)} ${round(-mid)} ${round(across)} ${round(-mid)} ${round(across)} ${round(-SUB)}`)
      cover(SUB, across, lineWidth / 2)
      const offset = tight && row++ % 2 ? HALF : 0
      const ringCount = Math.floor(count / PER_RING)
      const marks = ringCount + (count % PER_RING)
      if (!marks) return
      // A string longer than the glyph can rise packs its marks closer.
      const step = marks > 1 ? Math.min(STEP, (SPAN - SUB - FIRST - offset - bead) / (marks - 1)) : STEP
      let from = SUB
      for (let m = 0; m < marks; m++) {
        const depth = SUB + FIRST + offset + m * step
        if (m < ringCount) {
          const r = Math.min(ringMax, step * 0.48)
          const width = Math.max(0.5, Math.min(1.2, r * 0.5))
          segment(across, from, depth - r)
          from = depth + r
          glyph.rings.push({ x: round(across), y: round(-depth), r: round(r - width / 2), width: round(width) })
          cover(depth, across, r)
        } else {
          const r = Math.min(bead, step * 0.45)
          segment(across, from, depth)
          from = depth
          glyph.beads.push({ x: round(across), y: round(-depth), r: round(r) })
          cover(depth, across, r)
        }
      }
    })
    left += (heights[i] + 0.5) * pitch
  })

  glyph.box = {
    x: round(minX - PAD), y: round(minY - PAD),
    width: round(maxX - minX + 2 * PAD), height: round(maxY - minY + 2 * PAD),
  }
  return glyph
}
