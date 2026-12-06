// Phone gestures on the item list, through real touch input: a swipe up or
// down scrolls natively wherever it starts (on an item too, momentum
// included), a tap anywhere on a card opens it, swipe-left selects the row it
// starts on, swipe-right goes up a level, long-press drags (and the page
// stays put under the drag).
import { BASE, check, done, launch, seed, finger } from './helpers.mjs'

const leaf = (title, extra = {}) => ({ title, ...extra, children: {} })
// Filler first, so the page is long and (opening at its end) shows the cards under test.
const filler = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}`, { title: `Filler ${i}`, children: { a: leaf(`Sub ${i}a`), b: leaf(`Sub ${i}b`) } }]))
const g = {
  ...filler,
  list: { title: 'List', context: 'A note on the list', children: {
    grp: { title: 'Group', context: 'group note', children: { aaa: leaf('Aaa'), bbb: leaf('Bbb', { context: 'a note on b' }), ccc: leaf('Ccc', { tags: ['x'] }), ddd: leaf('Ddd') } },
    other: { title: 'Other', children: { xxx: leaf('Xxx') } },
  } },
  solo: leaf('Solo'),
}

const browser = await launch()
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const phone = await browser.newContext(PHONE)
await seed(phone, { g }, { 'active-depth': '3', 'active-view-mode': 'context' })
const p = await phone.newPage()
const errors = []
p.on('pageerror', e => errors.push(e.message))
const f = await finger(p)

const open = async (path = '/g/g') => {
  await p.goto(BASE + path)
  await p.waitForSelector('.item-title')
  await p.waitForTimeout(300)
}
const pathname = () => new URL(p.url()).pathname
const scrollY = () => p.evaluate(() => Math.round(window.scrollY))
const toEnd = async () => { await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(150) }
const box = (sel, re) => p.locator('.items-grid ' + sel, { hasText: re }).first().boundingBox()
// A point on the row's own text, clear of its badges.
const on = async (sel, re) => { const b = await box(sel, re); return { x: b.x + 8, y: b.y + b.height / 2 } }
const selected = () => p.$$eval('.user-highlighted .item-title', els => els.map(e => (e.childNodes[0]?.textContent ?? '').trim()).join())
const stored = () => p.evaluate(() => JSON.parse(localStorage.getItem('offline_graph_g')).structure)

await open()

// ── Scrolling: a swipe down moves the page, wherever it starts ─────────
for (const [name, sel, re] of [
  ['a level-1 title', '.layer1', /^List/],
  ['a level-2 label', '.layer2', /^Group/],
  ['a level-3 chip', '.layer3-item', /^Aaa/],
  ['a note', '.item-context', /^group note/],
]) {
  await toEnd()
  const at = await on(sel, re)
  const y0 = await scrollY()
  await f.down(at.x, at.y)
  await f.move(at.x, at.y, at.x, at.y + 200, 10)
  // Lift straight away: a finger that rests before lifting has no speed left to coast on.
  await f.up()
  const y1 = await scrollY()
  await p.waitForTimeout(900)
  const y2 = await scrollY()
  check(`swipe down starting on ${name} scrolls the page with the finger`, y0 - y1 > 150, `moved ${y0 - y1}px of 200`)
  check(`…and it keeps coasting after the finger lifts`, y1 - y2 > 10, `coasted ${y1 - y2}px`)
  check(`…without selecting or opening anything`, (await selected()) === '' && pathname() === '/g/g', `${await selected()} ${pathname()}`)
}

// A scroll that drifts sideways is still just a scroll: once the page has
// started moving, lifting the finger neither selects nor navigates.
for (const [name, dx] of [['left', -62], ['right', 62]]) {
  await open('/g/g/list')
  await toEnd()
  const at = await on('.layer2', /^Ccc/)
  const y0 = await scrollY()
  await f.swipe(at.x + 150, at.y, dx, 72, 10)
  await p.waitForTimeout(600)
  check(`a scroll drifting ${name} scrolls, and does nothing else`, y0 - (await scrollY()) > 30 && pathname() === '/g/g/list' && (await selected()) === '', `moved ${y0 - (await scrollY())}px, ${pathname()}, selected "${await selected()}"`)
}

// ── Tap: anywhere on a card opens the card ─────────────────────────────
for (const [name, sel, re] of [
  ['a level-3 chip', '.layer3-item', /^Aaa/],
  ['a level-2 label', '.layer2', /^Other/],
  ['the level-1 title', '.layer1', /^List/],
  ['a note', '.item-context', /^A note on the list/],
]) {
  await open()
  const at = await on(sel, re)
  await p.touchscreen.tap(at.x, at.y)
  await p.waitForTimeout(300)
  check(`tap on ${name} opens the card`, pathname() === '/g/g/list', pathname())
}
await open()
{
  const at = await on('.layer1', /^Solo/)
  await p.touchscreen.tap(at.x, at.y)
  await p.waitForTimeout(300)
  check('tap on a card with nothing inside stays put, selects nothing', pathname() === '/g/g' && (await selected()) === '', `${pathname()} ${await selected()}`)
  await p.locator('.items-grid .tag-pill-clickable', { hasText: /^x$/ }).tap()
  await p.waitForTimeout(400)
  check('tap on a tag pill opens its panel, not the card', pathname() === '/g/g' && (await p.locator('.results').count()) > 0, pathname())
}

// ── Swipe left: selects the row it starts on; again deselects ──────────
await open()
for (const [name, sel, re, want, ring] of [
  ['a level-3 chip', '.layer3-item', /^Aaa/, 'Aaa', '.layer3-item'],
  ['a level-3 note', '.item-context', /^a note on b/, 'Bbb', '.layer3-item'],
  ['a level-2 label', '.layer2', /^Group/, 'Group', '.layer2'],
  ['a level-2 note', '.item-context', /^group note/, 'Group', '.layer2'],
  ['the level-1 title', '.layer1', /^List/, 'List', '.layer1'],
  ['the level-1 note', '.item-context', /^A note on the list/, 'List', '.layer1'],
]) {
  let b = await box(sel, re)
  // Start well inside the row and travel left; the row must be wide enough or we start mid-screen.
  await f.swipe(Math.min(b.x + b.width - 4, b.x + 150), b.y + b.height / 2, -130, 4)
  const got = await selected()
  const onRing = await p.locator(`.items-grid ${ring}.user-highlighted`).count()
  check(`swipe left on ${name} selects ${want}`, got === want && onRing === 1 && pathname() === '/g/g', `selected "${got}", ${pathname()}`)
  // The selection bar that appeared moved the rows: find the row again.
  b = await box(sel, re)
  await f.swipe(Math.min(b.x + b.width - 4, b.x + 150), b.y + b.height / 2, -130, -4)
  check(`…and again deselects`, (await selected()) === '', await selected())
}
{
  // A start in the card's padding, just under its last line of chips, goes to the nearest row.
  const card = await p.locator('.items-grid .section-wrapper', { hasText: 'Xxx' }).boundingBox()
  const chip = await box('.layer3-row', /^Xxx/)
  const start = { x: chip.x + chip.width / 2, y: card.y + card.height - 1 }
  const inRow = await p.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-select-path]'), start)
  await f.swipe(start.x, start.y, -130, 0)
  check('swipe left starting in the gap under a row selects the nearest row', !inRow && (await selected()) === 'Xxx', `in a row: ${inRow}, selected "${await selected()}"`)
  await f.swipe(start.x, start.y, -130, 0)
}
{
  // Two rows selected: the selection bar offers copy/delete for both.
  for (const re of [/^Aaa/, /^Ddd/]) { const b = await box('.layer3-item', re); await f.swipe(b.x + b.width - 3, b.y + b.height / 2, -130, 0) }
  check('swipe left on a second row adds it to the selection', (await selected()) === 'Aaa,Ddd', await selected())
  check('the selection bar shows', (await p.locator('.items-grid .selection-toolbar .delete-toggle').count()) > 0)
}

// ── Swipe right: up a level (and the selection is dropped) ─────────────
await open('/g/g/list')
{
  const at = await on('.layer2', /^Aaa/)
  await f.swipe(at.x, at.y, 150, 5)
  check('swipe right goes up a level', pathname() === '/g/g', pathname())
  check('…with nothing selected', (await selected()) === '', await selected())
}

// ── Long-press drag: moves the item, the page stays put ────────────────
await open()
{
  const kids = async () => Object.keys((await stored()).list.children.grp.children).join()
  const from = await on('.layer3-item', /^Ddd/)
  const to = await box('.layer3-row', /^Aaa/)
  const y0 = await scrollY()
  await f.down(from.x, from.y)
  await p.waitForTimeout(700)
  check('holding a row picks it up', (await p.locator('.layer3-row.dragging').count()) === 1)
  // A long way up and back: a swipe like this would scroll the page.
  await f.move(from.x, from.y, from.x, from.y - 220, 10)
  const yMid = await scrollY()
  await f.move(from.x, from.y - 220, to.x + to.width * 0.12, to.y + to.height / 2, 10)
  await p.waitForTimeout(150)
  await f.up()
  await p.waitForTimeout(600)
  check('the page does not scroll under a drag', yMid === y0 && (await scrollY()) === y0, `${y0} → ${yMid} → ${await scrollY()}`)
  check('dropping on the left of a chip moves the item before it', (await kids()) === 'ddd,aaa,bbb,ccc', await kids())
  check('a drag opens nothing and selects nothing', pathname() === '/g/g' && (await selected()) === '', `${pathname()} ${await selected()}`)

  // Level 2, and a hold released in place (no move): nothing happens.
  const o = await on('.layer2', /^Other/)
  const grp = await box('.layer2-wrapper', /^Group/)
  await f.down(o.x, o.y)
  await p.waitForTimeout(700)
  await f.move(o.x, o.y, grp.x + grp.width * 0.1, grp.y + grp.height / 2, 8)
  await p.waitForTimeout(150)
  await f.up()
  await p.waitForTimeout(600)
  check('long-press drag at level 2 reorders', Object.keys((await stored()).list.children).join() === 'other,grp', Object.keys((await stored()).list.children).join())
  const s = await on('.layer1', /^Solo/)
  await f.down(s.x, s.y)
  await p.waitForTimeout(700)
  await f.up()
  await p.waitForTimeout(400)
  check('a hold released in place changes nothing', pathname() === '/g/g' && (await selected()) === '' && (await p.locator('.dragging').count()) === 0, `${pathname()} ${await selected()}`)
}

// A drag whose release never reaches the page (the system took the touch)
// must not leave scrolling blocked: the next touch ends it.
await open()
{
  const lost = ['pointerup', 'pointercancel', 'pointerout', 'pointerleave', 'lostpointercapture']
  await p.evaluate((types) => {
    window.__swallow = (e) => e.stopImmediatePropagation()
    for (const t of types) window.addEventListener(t, window.__swallow, true)
  }, lost)
  const at = await on('.layer3-item', /^Ddd/)
  await f.down(at.x, at.y)
  await p.waitForTimeout(700)
  await f.up()
  await p.evaluate((types) => { for (const t of types) window.removeEventListener(t, window.__swallow, true) }, lost)
  await p.waitForTimeout(200)
  const stuck = await p.locator('.layer3-row.dragging').count()
  // Next touch starts off every row, in the card's bottom padding.
  const card = await p.locator('.items-grid .section-wrapper', { hasText: 'Xxx' }).boundingBox()
  const y0 = await scrollY()
  await f.swipe(card.x + card.width / 2, card.y + card.height - 1, 0, 200, 10)
  await p.waitForTimeout(600)
  check('after a drag that was never released, the next swipe ends it and scrolls', stuck === 1 && (await p.locator('.dragging').count()) === 0 && y0 - (await scrollY()) > 150, `stuck ${stuck}, still dragging ${await p.locator('.dragging').count()}, moved ${y0 - (await scrollY())}px`)
}

// ── Search results: a swipe that starts on a result row scrolls too ────
await open()
{
  await p.tap('.search-panel-input')
  await p.keyboard.type('sub')
  await p.waitForSelector('.results .item-title')
  await p.evaluate(() => document.activeElement?.blur())
  await p.waitForTimeout(300)
  const at = await p.evaluate(() => {
    for (let y = 300; y < 600; y += 3) for (let x = 30; x < 360; x += 7) {
      const el = document.elementFromPoint(x, y)
      if (el?.closest('.results') && el.closest('.layer1, .layer2-wrapper, .layer3-row')) return { x, y }
    }
    return null
  })
  const y0 = await scrollY()
  if (at) {
    await f.down(at.x, at.y)
    await f.move(at.x, at.y, at.x, at.y + 180, 10)
    await f.up()
    await p.waitForTimeout(600)
  }
  check('swipe starting on a search result scrolls the page', !!at && y0 - (await scrollY()) > 120, `moved ${y0 - (await scrollY())}px`)
}

// ── Raw view: tap still opens the card; there are no rows to select ────
{
  const raw = await browser.newContext(PHONE)
  await seed(raw, { g }, { 'active-depth': '0' })
  const r = await raw.newPage()
  r.on('pageerror', e => errors.push(e.message))
  await r.goto(BASE + '/g/g')
  await r.waitForSelector('.section-raw')
  await r.waitForTimeout(300)
  const rf = await finger(r)
  const b = await r.locator('.items-grid .section-raw', { hasText: 'List' }).boundingBox()
  await rf.swipe(b.x + 200, b.y + 10, -130, 0)
  check('raw view: swipe left selects nothing', (await r.locator('.selection-toolbar').count()) === 0 && new URL(r.url()).pathname === '/g/g')
  await r.touchscreen.tap(b.x + 20, b.y + 10)
  await r.waitForTimeout(300)
  check('raw view: tap opens the card', new URL(r.url()).pathname === '/g/g/list', r.url())
}

check('no page errors', !errors.length, errors.join(' | '))
await done(browser)
