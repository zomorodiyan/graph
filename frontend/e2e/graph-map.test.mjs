// The map glyph at the right end of the breadcrumb row: it hangs down from a
// baseline with the items left to right, one fork line per sub-item, one
// hollow fork per five sub-items in a row that have nothing under them, a bead
// per sub-sub-item and a ring per five; it follows the page and its edits, and
// the depth button (at two levels there are no beads, and every sub-item counts
// as having nothing under it), staggers its beads when rows are tight, and
// shows in the header on wide screens and at the end of the list on phones.
import { BASE, check, done, launch, shot, seed } from './helpers.mjs'

const leaf = t => ({ title: t, children: {} })
const kids = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, leaf(`K${i}`)]))
const gm = {
  alpha: { title: 'Alpha', children: { a1: { title: 'A1', children: kids(5) }, a2: { title: 'A2', children: kids(2) } } },
  beta: leaf('Beta'),
  gamma: { title: 'Gamma', children: { g1: leaf('G1') } },
}
// Thirteen items with up to five sub-items each: too many rows for beads to
// sit side by side.
const subCounts = [2, 5, 1, 0, 3, 4, 2, 0, 3, 1, 4, 2, 3]
const big = Object.fromEntries(subCounts.map((n, i) => [`i${i}`, {
  title: `Item ${i}`,
  children: Object.fromEntries(Array.from({ length: n }, (_, j) => [`s${j}`, { title: `S${i}.${j}`, children: kids((i + j) % 5) }])),
}]))
// Sub-items with nothing under them, in runs of five, seven and ten, and a run
// of seven that a sub-item with two sub-sub-items breaks in the middle.
const withSubs = (title, counts) => ({
  title,
  children: Object.fromEntries(counts.map((n, j) => [`s${j}`, { title: `${title} ${j}`, children: kids(n) }])),
})
const runs = {
  five: withSubs('Five', [0, 0, 0, 0, 0]),
  seven: withSubs('Seven', [0, 0, 0, 0, 0, 0, 0]),
  ten: withSubs('Ten', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  broken: withSubs('Broken', [0, 0, 0, 2, 0, 0, 0]),
}

const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
await seed(ctx, { gm, big, runs }, { 'active-depth': '3' })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', e => errors.push(e.message))

const map = '.breadcrumb--header .graph-map'
const label = () => p.locator(map).getAttribute('aria-label')
const count = sel => p.locator(`${map} ${sel}`).count()
const beads = 'circle[fill="currentColor"]'
const rings = 'circle:not([fill])'
// A sub-item's own line is an open curve; a hollow fork is a closed outline.
const forkLines = 'path:not([d$="Z"])'
const hollows = 'path[d$="Z"]'

await p.goto(BASE + '/g/gm')
await p.waitForSelector('.item-title')
await shot(p, 'graph-map-desktop.png')
check('shows in the header', await p.locator(map).isVisible())
check('says what it shows', (await label()) === 'Map of this page: 3 items, 3 sub-items, 7 sub-sub-items', await label())
check('one fork line per sub-item', (await count(forkLines)) === 3 && (await count(hollows)) === 0, `${await count(forkLines)} ${await count(hollows)}`)
check('five sub-sub-items are one ring', (await count(rings)) === 1, String(await count(rings)))
check('the others are beads', (await count(beads)) === 2, String(await count(beads)))
const box = await p.locator(map).boundingBox()
const buttons = await p.locator('.graph-header-buttons').boundingBox()
check('sits at the right end of the breadcrumb, before the buttons', box.x > 600 && box.x + box.width <= buttons.x + 1, `${Math.round(box.x)} ${Math.round(buttons.x)}`)

// Hangs down from a baseline, items left to right: the stems hang from one
// line, in the page's order, and everything else is below them.
const stems = await p.locator(map).evaluate(svg => {
  const lines = [...svg.querySelectorAll('line')].map(l => ({ x: +l.getAttribute('x1'), y1: +l.getAttribute('y1'), y2: +l.getAttribute('y2') }))
  const baseline = Math.min(...lines.map(l => l.y1))
  const stems = lines.filter(l => l.y1 === baseline && l.y2 > l.y1)
  const marks = [...svg.querySelectorAll('circle')].map(c => +c.getAttribute('cy'))
  return { xs: stems.map(s => s.x), below: marks.every(y => stems.every(s => y > s.y2)) }
})
check('one stem per item, left to right in the page\'s order', stems.xs.length === 3 && stems.xs[0] < stems.xs[1] && stems.xs[1] < stems.xs[2], JSON.stringify(stems.xs))
check('beads and rings hang below the stems', stems.below)

// Follows an edit: right-click selects Beta, the toolbar adds a sub-item
await p.locator('.item-title', { hasText: /^Beta/ }).first().click({ button: 'right', position: { x: 4, y: 6 } })
await p.click('.graph-header-buttons .addsub-toggle')
await p.waitForSelector('.inline-edit-title')
await p.fill('.inline-edit-title', 'B1')
await p.locator('.inline-edit-title').press('Enter')
await p.waitForSelector(map)
await p.waitForTimeout(400)
check('follows an edit', (await label()) === 'Map of this page: 3 items, 4 sub-items, 7 sub-sub-items', await label())

// Follows the page: inside Alpha, its sub-items are the items. A1's five,
// which have nothing under them, are one hollow fork.
await p.goto(BASE + '/g/gm/alpha')
await p.waitForSelector('.item-title')
check('follows the page', (await label()) === 'Map of this page: 2 items, 7 sub-items, 0 sub-sub-items', await label())
check('no beads two levels down', (await count(beads)) === 0 && (await count(rings)) === 0)
check('five plain sub-items in a row are one hollow fork', (await count(hollows)) === 1 && (await count(forkLines)) === 2, `${await count(hollows)} ${await count(forkLines)}`)

// Hollow forks: one per full five in a run, before the lines left over; a
// sub-item with something under it ends the run.
await p.goto(BASE + '/g/runs')
await p.waitForSelector('.item-title')
await shot(p, 'graph-map-hollow.png')
check('hollow forks: the label still counts every sub-item', (await label()) === 'Map of this page: 4 items, 29 sub-items, 2 sub-sub-items', await label())
// What each item's stem forks into, by where its paths start (the stem's
// end). `end` is where a line ends, or the right side of a hollow fork's
// round end, whose radius is `half`.
const forksOf = () => p.locator(map).evaluate(svg => {
  const paths = [...svg.querySelectorAll('path')].map(path => {
    const d = path.getAttribute('d'), n = d.match(/-?\d+(\.\d+)?/g).map(Number)
    const arc = d.match(/A(\S+) \S+ \d \d \d (\S+) /)
    const style = getComputedStyle(path)
    return { hollow: d.endsWith('Z'), stem: n[0], end: arc ? +arc[2] : n[n.length - 2], half: arc ? +arc[1] : 0, fill: style.fill, stroke: parseFloat(style.strokeWidth) }
  })
  const stems = [...new Set(paths.map(q => q.stem))].sort((a, b) => a - b)
  return stems.map(x => paths.filter(q => q.stem === x))
})
const kindsOf = forks => forks.map(item => `${item.filter(q => q.hollow).length}+${item.filter(q => !q.hollow).length}`)
const forks = await forksOf()
const kinds = kindsOf(forks)
check('five are one hollow fork, seven one and two lines, ten two', kinds.slice(0, 3).join() === '1+0,1+2,2+0', kinds.join())
check('a sub-item with something under it breaks the run', kinds[3] === '0+7' && (await count(beads)) === 2, `${kinds[3]} ${await count(beads)}`)
const [hollow, ...rest] = [...(forks[1] ?? [])].sort((a, b) => Number(b.hollow) - Number(a.hollow))
check('the lines left over come after the hollow fork', rest.length === 2 && rest.every(q => q.end > hollow.end), JSON.stringify(forks[1]))
const all = forks.flat().filter(q => q.hollow)
check('a hollow fork is an outline with room inside', all.length === 4 && all.every(q => q.fill === 'none' && 2 * q.half - q.stroke >= 2), JSON.stringify(all[0]))

// The depth button: at two levels the page shows no sub-sub-items, so the map
// draws none either, and every sub-item counts as having nothing under it,
// which makes the run that something under it broke hollow forks as well.
const depthButton = '.graph-header-buttons .depth-toggle'
const showing = n => p.waitForSelector(`${depthButton}:text-is("${n}")`)
const threeLevelsHeight = (await p.locator(map).boundingBox()).height
await p.click(depthButton)
await showing(2)
await shot(p, 'graph-map-two-levels.png')
check('two levels: the label leaves out the sub-sub-items', (await label()) === 'Map of this page: 4 items, 29 sub-items', await label())
check('two levels: no beads, rings or threads, only the stems and forks', (await count(beads)) === 0 && (await count(rings)) === 0 && (await count('line')) === 4,
  `${await count(beads)} ${await count(rings)} ${await count('line')}`)
const twoLevels = kindsOf(await forksOf())
check('two levels: every five in a row are hollow, whatever is under them', twoLevels.join() === '1+0,1+2,2+0,1+2', twoLevels.join())
const twoLevelsHeight = (await p.locator(map).boundingBox()).height
check('two levels: it does not hang as far down', twoLevelsHeight < threeLevelsHeight, `${twoLevelsHeight} < ${threeLevelsHeight}`)
await p.click(depthButton)
await showing(3)
check('three levels again: the beads are back', (await count(beads)) === 2 && (await label()) === 'Map of this page: 4 items, 29 sub-items, 2 sub-sub-items', await label())
// Raw view (a long press) writes out every level, so the map shows them all.
await p.locator(depthButton).hover()
await p.mouse.down()
await p.waitForTimeout(700)
await p.mouse.up()
await showing('R')
check('raw view: the map shows every level', (await count(beads)) === 2 && (await label()) === 'Map of this page: 4 items, 29 sub-items, 2 sub-sub-items', await label())
await p.click(depthButton)
await showing(3)

// Tight rows: every bead stays clear of every other, and inside the drawing
await p.goto(BASE + '/g/big')
await p.waitForSelector('.item-title')
const bigBox = await p.locator(map).boundingBox()
check('a crowded page is wider than it is tall', bigBox.width > bigBox.height, `${Math.round(bigBox.width)}x${Math.round(bigBox.height)}`)
check('and about 80px wide', bigBox.width >= 76 && bigBox.width <= 84, String(Math.round(bigBox.width)))
const header = await p.locator('.graph-header').boundingBox()
check('without making the header much taller', header.height <= 90, String(Math.round(header.height)))
const tight = await p.locator(map).evaluate(svg => {
  const [vx, vy, vw, vh] = svg.getAttribute('viewBox').split(' ').map(Number)
  const dots = [...svg.querySelectorAll('circle[fill="currentColor"]')].map(c => ({ x: +c.getAttribute('cx'), y: +c.getAttribute('cy'), r: +c.getAttribute('r') }))
  let overlaps = 0
  for (let a = 0; a < dots.length; a++) for (let b = a + 1; b < dots.length; b++) {
    if (Math.hypot(dots[a].x - dots[b].x, dots[a].y - dots[b].y) < dots[a].r + dots[b].r - 0.15) overlaps++
  }
  const heights = new Set(dots.map(d => d.y)).size
  const inside = dots.every(d => d.x - d.r >= vx && d.x + d.r <= vx + vw && d.y - d.r >= vy && d.y + d.r <= vy + vh)
  return { n: dots.length, overlaps, heights, inside, r: Math.max(...dots.map(d => d.r)), vw }
})
check('a crowded page spans 145 units across, a quarter more than before', tight.vw > 143 && tight.vw < 151, String(tight.vw))
check('a crowded page keeps its beads apart', tight.n > 20 && tight.overlaps === 0, JSON.stringify(tight))
check('by starting every other string half a step lower', tight.heights > 4, String(tight.heights))
check('and keeps them inside the drawing', tight.inside)
check('beads stay close to full size', tight.r >= 1.9, String(tight.r))

// Phone: the footer breadcrumb carries it, at the end of the list
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
await seed(phone, { gm, big }, { 'active-depth': '3' })
const m = await phone.newPage()
m.on('pageerror', e => errors.push(e.message))
await m.goto(BASE + '/g/gm')
await m.waitForSelector('.item-title')
await m.waitForTimeout(300)
await shot(m, 'graph-map-phone.png')
check('phone: shows in the footer breadcrumb', await m.locator('.breadcrumb--footer .graph-map').isVisible())
check('phone: the header copy is hidden', !(await m.locator('.breadcrumb--header .graph-map').isVisible()))
const mb = await m.locator('.breadcrumb--footer .graph-map').boundingBox()
const lastCard = await m.locator('.items-grid .section').last().boundingBox()
check('phone: below the items, at the right', mb.y >= lastCard.y + lastCard.height - 1 && mb.x > 300, `${Math.round(mb.x)},${Math.round(mb.y)}`)
// A crowded page's wider map still fits beside the breadcrumb, inside the screen.
await m.goto(BASE + '/g/big')
await m.waitForSelector('.item-title')
await m.waitForTimeout(300)
await shot(m, 'graph-map-phone-crowded.png')
const wideMap = await m.locator('.breadcrumb--footer .graph-map').boundingBox()
const crumb = await m.locator('.breadcrumb--footer .crumb-col').last().boundingBox()
check('phone: a crowded page\'s map fits on the breadcrumb\'s row', wideMap.x >= crumb.x + crumb.width && wideMap.x + wideMap.width <= 390 && Math.abs(wideMap.y + wideMap.height / 2 - (crumb.y + crumb.height / 2)) < wideMap.height / 2,
  `${Math.round(wideMap.x)}..${Math.round(wideMap.x + wideMap.width)} crumb ends ${Math.round(crumb.x + crumb.width)}`)
check('phone: no sideways scroll', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
// The phone's depth button is in the compose row at the bottom; the footer map follows it too.
await m.goto(BASE + '/g/gm')
await m.waitForSelector('.item-title')
const footerMap = '.breadcrumb--footer .graph-map'
const footerLabel = () => m.locator(footerMap).getAttribute('aria-label')
check('phone: three levels draw the sub-sub-items', (await footerLabel()) === 'Map of this page: 3 items, 3 sub-items, 7 sub-sub-items' && (await m.locator(`${footerMap} circle`).count()) === 3, await footerLabel())
await m.locator('.agent-chat-view-buttons .depth-toggle').tap()
await m.waitForSelector('.agent-chat-view-buttons .depth-toggle:text-is("2")')
await shot(m, 'graph-map-phone-two-levels.png')
check('phone: two levels leave them off the map', (await footerLabel()) === 'Map of this page: 3 items, 3 sub-items' && (await m.locator(`${footerMap} circle`).count()) === 0, await footerLabel())

check('no page errors', !errors.length, errors.join(' | '))
await done(browser)
