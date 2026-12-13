// The map glyph at the right end of the breadcrumb row: one fork line per
// sub-item, a bead per sub-sub-item, a ring per five; it follows the page and
// its edits, staggers its beads when rows are tight, and shows in the header
// on wide screens and at the end of the list on phones.
import { BASE, check, done, launch, shot, seed } from './helpers.mjs'

const leaf = t => ({ title: t, children: {} })
const kids = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, leaf(`K${i}`)]))
const gm = {
  alpha: { title: 'Alpha', children: { a1: { title: 'A1', children: kids(5) }, a2: { title: 'A2', children: kids(2) } } },
  beta: leaf('Beta'),
  gamma: { title: 'Gamma', children: { g1: leaf('G1') } },
}
// Thirteen items with up to five sub-items each: too many rows for beads to
// sit one above another.
const subCounts = [2, 5, 1, 0, 3, 4, 2, 0, 3, 1, 4, 2, 3]
const big = Object.fromEntries(subCounts.map((n, i) => [`i${i}`, {
  title: `Item ${i}`,
  children: Object.fromEntries(Array.from({ length: n }, (_, j) => [`s${j}`, { title: `S${i}.${j}`, children: kids((i + j) % 5) }])),
}]))

const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
await seed(ctx, { gm, big }, { 'active-depth': '3' })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', e => errors.push(e.message))

const map = '.breadcrumb--header .graph-map'
const label = () => p.locator(map).getAttribute('aria-label')
const count = sel => p.locator(`${map} ${sel}`).count()
const beads = 'circle[fill="currentColor"]'
const rings = 'circle:not([fill])'

await p.goto(BASE + '/g/gm')
await p.waitForSelector('.item-title')
await shot(p, 'graph-map-desktop.png')
check('shows in the header', await p.locator(map).isVisible())
check('says what it shows', (await label()) === 'Map of this page: 3 items, 3 sub-items, 7 sub-sub-items', await label())
check('one fork line per sub-item', (await count('path')) === 3, String(await count('path')))
check('five sub-sub-items are one ring', (await count(rings)) === 1, String(await count(rings)))
check('the others are beads', (await count(beads)) === 2, String(await count(beads)))
const box = await p.locator(map).boundingBox()
const buttons = await p.locator('.graph-header-buttons').boundingBox()
check('sits at the right end of the breadcrumb, before the buttons', box.x > 600 && box.x + box.width <= buttons.x + 1, `${Math.round(box.x)} ${Math.round(buttons.x)}`)

// Follows an edit: right-click selects Beta, the toolbar adds a sub-item
await p.locator('.item-title', { hasText: /^Beta/ }).first().click({ button: 'right', position: { x: 4, y: 6 } })
await p.click('.graph-header-buttons .addsub-toggle')
await p.waitForSelector('.inline-edit-title')
await p.fill('.inline-edit-title', 'B1')
await p.locator('.inline-edit-title').press('Enter')
await p.waitForSelector(map)
await p.waitForTimeout(400)
check('follows an edit', (await label()) === 'Map of this page: 3 items, 4 sub-items, 7 sub-sub-items', await label())

// Follows the page: inside Alpha, its sub-items are the items
await p.goto(BASE + '/g/gm/alpha')
await p.waitForSelector('.item-title')
check('follows the page', (await label()) === 'Map of this page: 2 items, 7 sub-items, 0 sub-sub-items', await label())
check('no beads two levels down', (await count(beads)) === 0 && (await count(rings)) === 0)

// Tight rows: every bead stays clear of every other, and inside the box
await p.goto(BASE + '/g/big')
await p.waitForSelector('.item-title')
const tight = await p.locator(map).evaluate(svg => {
  const shift = svg.querySelector('g').getAttribute('transform').match(/-?[\d.]+/g).map(Number)
  const dots = [...svg.querySelectorAll('circle[fill="currentColor"]')].map(c => ({ x: +c.getAttribute('cx'), y: +c.getAttribute('cy'), r: +c.getAttribute('r') }))
  let overlaps = 0
  for (let a = 0; a < dots.length; a++) for (let b = a + 1; b < dots.length; b++) {
    if (Math.hypot(dots[a].x - dots[b].x, dots[a].y - dots[b].y) < dots[a].r + dots[b].r - 0.15) overlaps++
  }
  const firstX = new Set(dots.map(d => d.x)).size
  const inside = dots.every(d => d.x + shift[0] - d.r >= 0 && d.x + shift[0] + d.r <= 120 && d.y + shift[1] - d.r >= 0 && d.y + shift[1] + d.r <= 120)
  return { n: dots.length, overlaps, firstX, inside, r: Math.max(...dots.map(d => d.r)) }
})
check('a crowded page keeps its beads apart', tight.n > 20 && tight.overlaps === 0, JSON.stringify(tight))
check('by starting every other string half a step later', tight.firstX > 4, String(tight.firstX))
check('and keeps them inside the box', tight.inside)
check('beads stay close to full size', tight.r >= 1.9, String(tight.r))

// Phone: the footer breadcrumb carries it, at the end of the list
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
await seed(phone, { gm }, { 'active-depth': '3' })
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

check('no page errors', !errors.length, errors.join(' | '))
await done(browser)
