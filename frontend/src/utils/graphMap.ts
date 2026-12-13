// Geometry of the graph map glyph (see components/GraphMapGlyph.tsx): a tiny
// picture of the three levels on the current page.
//
// It hangs down from a baseline, like a row of tassels:
//   - items run left to right, in the page's order
//   - each item is a stem that drops and forks into one line per sub-item
//   - five sub-items in a row that have nothing under them are one hollow
//     fork, a narrow loop in the room of two lines, so seven of them are a
//     hollow fork and two lines
//   - sub-sub-items are beads on the thread that hangs on from a sub-item, and
//     five of them are drawn as one ring, so 13 is two rings and three beads
//   - with more rows than fit, the rows move closer and the lines and beads
//     get finer, so the drawing never spans more than SPAN units across
//   - once the rows are too close for beads to sit side by side, every other
//     string starts half a step lower, so the beads slot between each other

export interface MapGlyph {
  /** The area the drawing fills, in its own units: the SVG's viewBox. */
  box: { x: number; y: number; width: number; height: number }
  lineWidth: number
  /** Straight segments: stems, and the threads the beads hang on. */
  lines: { x1: number; y1: number; x2: number; y2: number }[]
  /** Curved links from a stem's end to a sub-item, as SVG path data. */
  forks: string[]
  /** Five sub-items with nothing under them each: a closed outline, as SVG path data. */
  hollows: string[]
  /** How thick the hollow forks' outlines are. */
  hollowWidth: number
  /** One sub-sub-item each. */
  beads: { x: number; y: number; r: number }[]
  /** Five sub-sub-items each. */
  rings: { x: number; y: number; r: number; width: number }[]
}

const SPAN = 145            // the most a drawing spans across
const DROP = 116            // about the most it hangs down
const PITCH = SPAN / 25.625 // normal distance between sub-item rows
const OPEN = 1.875          // how many times PITCH the rows of a small graph open up to
const PAD = 1               // room round the drawing, so edges are not clipped
// How far down from the baseline each part sits:
const STEM = 10             // where every stem starts
const FORK = 32             // where a stem forks
const SUB = 62              // where a sub-item's line ends and its thread begins
const FIRST = 8.5           // from SUB to the first bead
const STEP = 8.5            // bead to bead, when there is room
const HALF = STEP / 2       // how much lower a staggered string starts
const BEAD = 2.4            // bead radius at normal pitch
const PER_RING = 5
const PER_HOLLOW = 5        // sub-items one hollow fork stands for
const HOLLOW_ROWS = 2       // rows a hollow fork takes
const HOLLOW = 2.6          // half the width of a hollow fork, when there is room

const round = (n: number) => Math.round(n * 10) / 10

/** What a stem forks into: a line to a sub-item with `count` sub-sub-items, or a hollow fork. */
interface Prong { count: number; hollow: boolean }

// An item's sub-items as what its stem forks into, left to right. Every five
// in a row that have nothing under them become one hollow fork; the one to
// four left over in such a run stay lines, after its hollow forks. A sub-item
// that has something under it ends the run.
function prongsOf(subs: number[]): Prong[] {
  const prongs: Prong[] = []
  let run = 0
  const flush = () => {
    for (let n = Math.floor(run / PER_HOLLOW); n > 0; n--) prongs.push({ count: 0, hollow: true })
    for (let n = run % PER_HOLLOW; n > 0; n--) prongs.push({ count: 0, hollow: false })
    run = 0
  }
  for (const count of subs) {
    if (count === 0) run++
    else { flush(); prongs.push({ count, hollow: false }) }
  }
  flush()
  return prongs
}

/**
 * `items` lists the page's items in order; each is the list of its sub-items,
 * given as how many sub-sub-items that sub-item has (a page that shows only
 * two levels gives every sub-item as 0). Returns null for an empty page.
 */
export function graphMapGlyph(items: number[][]): MapGlyph | null {
  if (!items.length) return null
  const forks = items.map(prongsOf)
  const room = (prong: Prong) => (prong.hollow ? HOLLOW_ROWS : 1)
  // An item takes one row per line and two per hollow fork, and at least two
  // so that items with few or no sub-items still stand apart from their
  // neighbours.
  const sizes = forks.map(prongs => prongs.reduce((a, prong) => a + room(prong), 0))
  const widths = sizes.map(size => Math.max(2, size))
  const rows = widths.reduce((a, w) => a + w, 0) + 0.5 * (items.length - 1)
  // A small graph opens up to OPEN times the normal pitch and no further: it
  // stays a small glyph instead of stretching to fill the box.
  const pitch = Math.min(SPAN / rows, OPEN * PITCH)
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
  // A hollow fork is as wide as its two rows allow while staying clear of its
  // neighbours, up to HOLLOW, and its outline is thin enough to leave the
  // inside open.
  const half = Math.min(HOLLOW * Math.max(1, scale), 0.62 * pitch)
  const hollowWidth = Math.max(0.45, Math.min(lineWidth, half * 0.6))

  const glyph: MapGlyph = {
    box: { x: 0, y: 0, width: 0, height: 0 },
    lineWidth: round(lineWidth), lines: [], forks: [],
    hollows: [], hollowWidth: round(hollowWidth), beads: [], rings: [],
  }
  // Everything below is placed by `depth` (how far down from the baseline) and
  // `across` (how far along it, left to right): the point (across, depth).
  const at = (depth: number, across: number) => `${round(across)} ${round(depth)}`
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  const cover = (depth: number, across: number, r: number) => {
    minX = Math.min(minX, across - r); maxX = Math.max(maxX, across + r)
    minY = Math.min(minY, depth - r); maxY = Math.max(maxY, depth + r)
  }
  const segment = (across: number, from: number, to: number) => {
    glyph.lines.push({ x1: round(across), y1: round(from), x2: round(across), y2: round(to) })
    cover(from, across, lineWidth / 2); cover(to, across, lineWidth / 2)
  }

  const mid = (FORK + SUB) / 2
  let left = 0
  // Counts what the stems fork into along the whole glyph, so the stagger
  // carries on from one item to the next. A hollow fork counts as one line.
  let row = 0
  forks.forEach((prongs, i) => {
    const stemAt = left + (widths[i] * pitch) / 2
    segment(stemAt, STEM, FORK)
    let before = 0   // rows this item's earlier lines and hollow forks take
    prongs.forEach(prong => {
      const across = left + ((widths[i] - sizes[i]) / 2 + before + room(prong) / 2) * pitch
      before += room(prong)
      if (prong.hollow) {
        // Two of the fork's own curves, a little apart, closed by a round end.
        const end = SUB - half
        const bend = (FORK + end) / 2
        glyph.hollows.push(`M${at(FORK, stemAt)}C${at(bend, stemAt)} ${at(bend, across - half)} ${at(end, across - half)}`
          + `A${round(half)} ${round(half)} 0 0 0 ${at(end, across + half)}`
          + `C${at(bend, across + half)} ${at(bend, stemAt)} ${at(FORK, stemAt)}Z`)
        cover(SUB, across - half, hollowWidth / 2); cover(SUB, across + half, hollowWidth / 2)
        if (tight) row++
        return
      }
      glyph.forks.push(`M${at(FORK, stemAt)}C${at(mid, stemAt)} ${at(mid, across)} ${at(SUB, across)}`)
      cover(SUB, across, lineWidth / 2)
      const offset = tight && row++ % 2 ? HALF : 0
      const ringCount = Math.floor(prong.count / PER_RING)
      const marks = ringCount + (prong.count % PER_RING)
      if (!marks) return
      // A string longer than the glyph can hang packs its marks closer.
      const step = marks > 1 ? Math.min(STEP, (DROP - SUB - FIRST - offset - bead) / (marks - 1)) : STEP
      let from = SUB
      for (let m = 0; m < marks; m++) {
        const depth = SUB + FIRST + offset + m * step
        if (m < ringCount) {
          const r = Math.min(ringMax, step * 0.48)
          const width = Math.max(0.5, Math.min(1.2, r * 0.5))
          segment(across, from, depth - r)
          from = depth + r
          glyph.rings.push({ x: round(across), y: round(depth), r: round(r - width / 2), width: round(width) })
          cover(depth, across, r)
        } else {
          const r = Math.min(bead, step * 0.45)
          segment(across, from, depth)
          from = depth
          glyph.beads.push({ x: round(across), y: round(depth), r: round(r) })
          cover(depth, across, r)
        }
      }
    })
    left += (widths[i] + 0.5) * pitch
  })

  glyph.box = {
    x: round(minX - PAD), y: round(minY - PAD),
    width: round(maxX - minX + 2 * PAD), height: round(maxY - minY + 2 * PAD),
  }
  return glyph
}
