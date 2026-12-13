// Geometry of the graph map glyph (see components/GraphMapGlyph.tsx): a tiny
// picture of the three levels on the current page, drawn in a 120x120 box.
//
//   - each item is a stem that forks into one line per sub-item
//   - sub-sub-items are beads on the thread that runs on from a sub-item
//   - five sub-sub-items are drawn as one ring, so 13 is two rings and three beads
//   - the glyph stays square: with more rows than fit, the rows move closer and
//     the lines and beads get finer
//   - once the rows are too close for beads to sit one above another, every
//     other string starts half a step later, so the beads slot between each other

export interface MapGlyph {
  lineWidth: number
  /** Shift that centres the drawing in the 120x120 box. */
  dx: number
  dy: number
  /** Straight segments: stems, and the threads under the beads. */
  lines: { x1: number; y1: number; x2: number; y2: number }[]
  /** Curved links from a stem's end to a sub-item, as SVG path data. */
  forks: string[]
  /** One sub-sub-item each. */
  beads: { x: number; y: number; r: number }[]
  /** Five sub-sub-items each. */
  rings: { x: number; y: number; r: number; width: number }[]
}

const BOX = 120
const SPAN = 116            // drawing height and width inside the box
const PITCH = SPAN / 20.5   // normal distance between sub-item rows
const STEM_X = 10           // where every stem starts
const FORK_X = 32           // where a stem forks
const SUB_X = 62            // where a sub-item's line ends and its thread begins
const FIRST = 8.5           // from SUB_X to the first bead
const STEP = 8.5            // bead to bead, when there is room
const HALF = STEP / 2       // how much later a staggered string starts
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

  const glyph: MapGlyph = { lineWidth: round(lineWidth), dx: 0, dy: 0, lines: [], forks: [], beads: [], rings: [] }
  // Extent of everything drawn, for centring.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  const cover = (x: number, y: number, r: number) => {
    minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r)
    minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r)
  }
  const segment = (x1: number, y: number, x2: number) => {
    glyph.lines.push({ x1: round(x1), y1: round(y), x2: round(x2), y2: round(y) })
    cover(x1, y, lineWidth / 2); cover(x2, y, lineWidth / 2)
  }

  const mid = (FORK_X + SUB_X) / 2
  let top = 2
  // Counts sub-items down the whole glyph, so the stagger carries on from one
  // item to the next.
  let row = 0
  items.forEach((subs, i) => {
    const stemY = top + (heights[i] * pitch) / 2
    segment(STEM_X, stemY, FORK_X)
    subs.forEach((count, j) => {
      const y = top + ((heights[i] - subs.length) / 2 + j + 0.5) * pitch
      glyph.forks.push(`M${round(FORK_X)} ${round(stemY)}C${round(mid)} ${round(stemY)} ${round(mid)} ${round(y)} ${round(SUB_X)} ${round(y)}`)
      cover(SUB_X, y, lineWidth / 2)
      const offset = tight && row++ % 2 ? HALF : 0
      const ringCount = Math.floor(count / PER_RING)
      const marks = ringCount + (count % PER_RING)
      if (!marks) return
      // A string longer than the box packs its marks closer.
      const step = marks > 1 ? Math.min(STEP, (SPAN - SUB_X - FIRST - offset - bead) / (marks - 1)) : STEP
      let from = SUB_X
      for (let m = 0; m < marks; m++) {
        const x = SUB_X + FIRST + offset + m * step
        if (m < ringCount) {
          const r = Math.min(ringMax, step * 0.48)
          const width = Math.max(0.5, Math.min(1.2, r * 0.5))
          segment(from, y, x - r)
          from = x + r
          glyph.rings.push({ x: round(x), y: round(y), r: round(r - width / 2), width: round(width) })
          cover(x, y, r)
        } else {
          const r = Math.min(bead, step * 0.45)
          segment(from, y, x)
          from = x
          glyph.beads.push({ x: round(x), y: round(y), r: round(r) })
          cover(x, y, r)
        }
      }
    })
    top += (heights[i] + 0.5) * pitch
  })

  glyph.dx = round(BOX / 2 - (minX + maxX) / 2)
  glyph.dy = round(BOX / 2 - (minY + maxY) / 2)
  return glyph
}
