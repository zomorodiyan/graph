// Shared bits for the e2e tests (see run.mjs).
import { chromium } from 'playwright-core'

export const BASE = process.env.BASE ?? 'http://localhost:5173'

let fails = 0
export function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
  if (!ok) fails++
}
export function done(browser) {
  return browser.close().then(() => {
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
    process.exit(fails ? 1 : 0)
  })
}

export function launch() {
  return chromium.launch({ channel: 'chrome', headless: true })
}

// Saves a screenshot only when SCREENSHOTS=<dir> is set.
export function shot(page, name) {
  const dir = process.env.SCREENSHOTS
  return dir ? page.screenshot({ path: `${dir}/${name}`, fullPage: true }) : Promise.resolve()
}

// Seeds the given graphs ({ name: structureObject }) into localStorage once
// per browser context (sessionStorage guards against reseeding on reload).
export function seed(context, graphs, extra = {}) {
  return context.addInitScript(([graphs, extra]) => {
    if (sessionStorage.getItem('e2e-seeded')) return
    localStorage.clear()
    localStorage.setItem('offline_graphs', JSON.stringify(Object.keys(graphs)))
    for (const [name, structure] of Object.entries(graphs)) {
      localStorage.setItem('offline_graph_' + name, JSON.stringify({ metadata: { title: name, description: '', version: '1.0' }, structure }))
    }
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v)
    sessionStorage.setItem('e2e-seeded', '1')
  }, [graphs, extra])
}

// One finger on a phone page (a context with hasTouch) — real touch input
// through the browser's own gesture handling (native scrolling, touch-action,
// click synthesis), which dispatched pointer/touch events skip.
export async function finger(page) {
  const cdp = await page.context().newCDPSession(page)
  // Each event carries its own time, 12ms apart within a move, so the speed
  // the browser sees (which decides whether a swipe coasts on after the
  // lift) doesn't depend on how fast this machine happens to deliver them.
  let clock = 0
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
    type, timestamp: clock, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }],
  })
  const down = (x, y) => { clock = Date.now() / 1000; return send('touchStart', x, y) }
  const up = () => { clock += 0.004; return send('touchEnd') }
  // Straight line from (x0, y0) to (x1, y1), finger staying down.
  const move = async (x0, y0, x1, y1, steps = 8) => {
    clock = Math.max(clock, Date.now() / 1000)
    for (let i = 1; i <= steps; i++) {
      clock += 0.012
      await send('touchMove', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps)
      await page.waitForTimeout(12)
    }
  }
  return {
    down, up, move,
    // Down at (x, y), move by (dx, dy), lift.
    async swipe(x, y, dx, dy, steps = 8) {
      await down(x, y)
      await move(x, y, x + dx, y + dy, steps)
      await up()
      await page.waitForTimeout(250)
    },
    // Swipe left starting on the element: how a phone selects an item row.
    async swipeLeftOn(locator) {
      const b = await locator.first().boundingBox()
      await this.swipe(Math.min(b.x + b.width - 4, b.x + 150), b.y + b.height / 2, -130, 0)
    },
  }
}

// YYYY-MM-DD, `offset` days from today (local time).
export function isoFromToday(offset) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Item titles in render order, without their badges/pills.
export function titles(page) {
  return page.$$eval('.item-title', els => els.map(e => (e.childNodes[0]?.textContent ?? '').trim()))
}
