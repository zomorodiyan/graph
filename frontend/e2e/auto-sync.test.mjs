// Sync runs on its own: when the app opens, shortly after an edit, when the
// network comes back. The compose row's mark shows the state (up to date,
// pending, syncing, offline, failed) and taps to sync now — or to the Keys
// panel when there's no token. Never contacts GitHub (see fakeGist.mjs).
import { BASE, check, done, launch, seed } from './helpers.mjs'
import { fakeGist } from './fakeGist.mjs'

const iso = minutesAgo => new Date(Date.now() - minutesAgo * 60e3).toISOString()
const T0 = iso(120)
const meta = { week: { display_name: 'Week', description: '', icon: '📊', modified_at: T0 } }

const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
const gist = await fakeGist(ctx, { files: { 'week.txt': '# Monday\n## Gym\n' }, meta, updatedAt: T0 })
await seed(ctx, {}, { gist_pat: 'ghp_test', gist_id: 'g1' })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', e => errors.push(e.message))
const mark = () => p.locator('.agent-chat-input-row .sync-toggle')
const phase = () => mark().getAttribute('data-phase')

// Opening the app syncs, no tap needed
await p.goto(BASE + '/')
check('opening the app reads the Gist', !!(await gist.waitForGet()))
await p.waitForSelector('.sync-toggle[data-phase="idle"]', { timeout: 8000 })
check('the mark shows up to date', (await mark().textContent()).trim() === '✓' && (await mark().getAttribute('title')).includes('up to date'))

// A later sync asks "only if changed" and gets a 304
let from = gist.requests.length
await p.click('.sync-toggle')
const again = await gist.waitForGet({ from })
check('the next read sends the ETag and takes the 304', again?.headers['if-none-match'] === '"v1"' && again.status === 304, JSON.stringify({ h: again?.headers['if-none-match'], s: again?.status }))
await p.waitForSelector('.notification')
check('a tap reports the result', (await p.textContent('.notification')).includes('up to date'))

// An edit is pushed on its own; the mark shows only while there is something to say
await p.goto(BASE + '/g/week')
await p.waitForSelector('.item-title')
await p.waitForTimeout(300)
check('inside a graph with nothing to say: no mark', (await mark().count()) === 0)
from = gist.requests.length
await p.locator('.item-title', { hasText: /^Monday/ }).click({ modifiers: ['Shift'], position: { x: 4, y: 6 } })
await p.waitForSelector('.inline-edit-title')
await p.fill('.inline-edit-title', 'Monday 2')
await p.locator('.inline-edit-title').press('Enter')
await p.waitForSelector('.agent-chat-input-row .sync-toggle[data-phase="pending"]', { timeout: 3000 })
check('right after an edit the mark shows changes waiting', (await mark().textContent()).trim() === '•')
const push = await gist.waitForPatch({ from, timeout: 8000 })
check('the edit is pushed without a tap', push?.body.files['week.txt']?.content.includes('Monday 2'), JSON.stringify(push?.body))
check('the meta timestamp moves with it', new Date(gist.meta().week.modified_at) > new Date(T0))
await p.waitForFunction(() => !document.querySelector('.agent-chat-input-row .sync-toggle'), null, { timeout: 8000 })
check('once up to date the mark goes away again', true)

// A failed sync shows on the mark with the reason; a tap retries
gist.fail = { status: 500, message: 'boom' }
await p.goto(BASE + '/')
await p.waitForSelector('.sync-toggle[data-phase="error"]', { timeout: 8000 })
check('failure: the mark says so and names the reason', (await mark().textContent()).trim() === '!' && (await mark().getAttribute('title')).includes('boom'))
gist.fail = null
await p.click('.sync-toggle')
await p.waitForSelector('.sync-toggle[data-phase="idle"]', { timeout: 8000 })
check('a tap retries and clears it', true)

// Offline
await ctx.setOffline(true)
const wentOffline = await p.waitForSelector('.sync-toggle[data-phase="offline"]', { timeout: 3000 }).then(() => true, () => false)
check('offline shows on the mark', wentOffline, await phase())
from = gist.requests.length
await ctx.setOffline(false)
await p.waitForSelector('.sync-toggle[data-phase="idle"]', { timeout: 8000 })
check('back online syncs again', (await gist.waitForGet({ from })) !== null)

// No token: the mark says not connected and opens the Keys panel
const noPat = await browser.newContext({ viewport: { width: 1200, height: 900 } })
await noPat.route('https://api.github.com/**', r => r.abort())
await seed(noPat, { week: { a: { title: 'A', children: {} } } })
const q = await noPat.newPage()
q.on('pageerror', e => errors.push(e.message))
await q.goto(BASE + '/')
await q.waitForSelector('.sync-toggle')
check('no token: not connected', (await q.getAttribute('.sync-toggle', 'data-phase')) === 'off')
await q.click('.sync-toggle')
await q.waitForSelector('.keys-panel')
check('tapping it opens the Keys panel', await q.isVisible('.keys-panel'))
await q.getByRole('button', { name: 'Close' }).click()
await q.goto(BASE + '/g/week')
await q.waitForSelector('.item-title')
check('no token: nothing inside a graph', (await q.locator('.agent-chat-input-row .sync-toggle').count()) === 0)

check('no page errors', !errors.length, errors.join(' | '))
await done(browser)
