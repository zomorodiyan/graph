// Sync notices a graph's file changed on the Gist even when the meta
// timestamp didn't move (an agent writing through GitHub's API) and pulls
// it; when both sides changed since the last sync it keeps the newer
// version and offers the other in a banner that swaps them. Never contacts
// GitHub (see fakeGist.mjs).
import { BASE, check, done, launch, seed, shot, titles } from './helpers.mjs'
import { fakeGist, hashText } from './fakeGist.mjs'

const iso = minutesAgo => new Date(Date.now() - minutesAgo * 60e3).toISOString()
const T0 = iso(120)
const metaFor = (modified) => ({ week: { display_name: 'Week', description: '', icon: '📊', modified_at: modified } })

const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
const gist = await fakeGist(ctx, { files: { 'week.txt': '# Monday\n## Gym\n' }, meta: metaFor(T0), updatedAt: T0 })
await seed(ctx, {}, { gist_pat: 'ghp_test', gist_id: 'g1' })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', e => errors.push(e.message))
const status = name => p.evaluate(n => JSON.parse(localStorage.getItem('sync_status_' + n) ?? 'null'), name)
const other = name => p.evaluate(n => JSON.parse(localStorage.getItem('sync_other_' + n) ?? 'null'), name)
const banner = () => p.locator('.sync-banner--header')
const hasTitle = (page, text) => page.waitForFunction(t => [...document.querySelectorAll('.item-title')].some(e => e.textContent.includes(t)), text, { timeout: 8000 })
const rename = async (page, from, to) => {
  await page.locator('.item-title', { hasText: new RegExp('^' + from) }).first().click({ modifiers: ['Shift'], position: { x: 4, y: 6 } })
  await page.waitForSelector('.inline-edit-title')
  await page.fill('.inline-edit-title', to)
  await page.locator('.inline-edit-title').press('Enter')
}

// Opening the app syncs: the Gist's graph is pulled and its file hash recorded
await p.goto(BASE + '/')
await p.waitForSelector('.graph-card .graph-name:has-text("Week")', { timeout: 8000 })
let st = await status('week')
check('first sync pulls the graph and records the file hash', st?.direction === 'pull' && st?.remoteHash === hashText('# Monday\n## Gym'), JSON.stringify(st))
check('nothing to push', gist.patches().length === 0)

// A — an agent rewrote the file; the meta timestamp did not move
const T1 = iso(5)
gist.setFile('week.txt', '# Monday\n## Gym\n## Swim\n', T1)
let from = gist.requests.length
await p.click('.sync-toggle')
const fix = await gist.waitForPatch({ from })
check('the change is noticed; only the meta timestamp is written back, set to the Gist\'s write time',
  fix && Object.keys(fix.body.files).join() === '_graph_meta.json' && JSON.parse(fix.body.files['_graph_meta.json'].content).week.modified_at === T1,
  JSON.stringify(fix?.body))
await p.waitForSelector('.notification')
st = await status('week')
check('pulled, no conflict, new hash', st.direction === 'pull' && !st.other && st.remoteHash === hashText('# Monday\n## Gym\n## Swim'), JSON.stringify(st))
await p.goto(BASE + '/g/week')
await p.waitForSelector('.item-title')
check('the agent\'s item is in the app', (await titles(p)).includes('Swim'), (await titles(p)).join())
check('no banner', (await banner().count()) === 0)

// B — both changed since the last sync, this device later: its version wins, the Gist's is kept aside
gist.setFile('week.txt', '# Monday\n## Gym\n## Swim\n## Yoga\n', iso(1))
from = gist.requests.length
await rename(p, 'Monday', 'Monday!')
const push = await gist.waitForPatch({ from, timeout: 8000 })
check('this device\'s version is pushed on its own', push?.body.files['week.txt']?.content.includes('Monday!') && !push.body.files['week.txt'].content.includes('Yoga'), JSON.stringify(push?.body))
await p.waitForSelector('.sync-banner--header', { timeout: 8000 })
check('banner: kept this device\'s version, offers the Gist\'s', (await banner().getAttribute('data-source')) === 'remote' && (await banner().locator('.sync-banner-swap').textContent()).includes('Gist'))
check('the Gist\'s version is kept aside', (await other('week'))?.text.includes('Yoga'))
await shot(p, 'sync-conflict.png')

// Swap — and swap is pushed; the banner flips so it can be swapped back
from = gist.requests.length
await banner().locator('.sync-banner-swap').click()
await hasTitle(p, 'Yoga')
let t = await titles(p)
check('swap shows the Gist\'s version', t.includes('Yoga') && !t.some(x => x.startsWith('Monday!')), t.join())
check('banner flips to offer this device\'s version', (await banner().getAttribute('data-source')) === 'local')
const push2 = await gist.waitForPatch({ from, timeout: 8000 })
check('the swapped-in version is pushed', push2?.body.files['week.txt']?.content.includes('Yoga'))
check('this device\'s version is the one kept aside now', (await other('week'))?.text.includes('Monday!'))
await banner().locator('.sync-banner-dismiss').click()
check('dismiss forgets the other version', (await banner().count()) === 0 && (await other('week')) === null && !(await status('week')).other)

// C — both changed, the Gist later: its version wins, this device's is kept aside
from = gist.requests.length
await rename(p, 'Gym', 'Gym!')
gist.setFile('week.txt', '# Monday\n## Gym\n## Swim\n## Yoga\n## Run\n', new Date(Date.now() + 30e3).toISOString())
await hasTitle(p, 'Run')
t = await titles(p)
check('the Gist\'s version is shown', t.includes('Run') && !t.some(x => x.startsWith('Gym!')), t.join())
const meta = await gist.waitForPatch({ from, timeout: 8000 })
check('nothing but the meta timestamp is pushed', meta && Object.keys(meta.body.files).join() === '_graph_meta.json', JSON.stringify(meta?.body))
check('this device\'s version is kept aside', (await other('week'))?.text.includes('Gym!') && (await status('week')).other?.source === 'local')
check('banner offers this device\'s version', (await banner().getAttribute('data-source')) === 'local')
await banner().locator('.sync-banner-swap').click()
await hasTitle(p, 'Gym!')
check('swapping brings it back', (await titles(p)).some(x => x.startsWith('Gym!')) && (await banner().getAttribute('data-source')) === 'remote')

// The home page marks the graph
await p.goto(BASE + '/')
await p.waitForSelector('.graph-card')
check('home: the graph is badged as having two versions', (await p.locator('.graph-card .sync-badge--conflict').count()) === 1)

// Phone: the footer copy of the banner, above the bottom bar
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
const now = new Date().toISOString()
await fakeGist(phone, { files: { 'week.txt': '# Monday\n## Gym' }, meta: metaFor(T0), updatedAt: T0 })
await seed(phone, { week: { monday: { title: 'Monday', children: { gym: { title: 'Gym', children: {} } } } } }, {
  gist_pat: 'ghp_test',
  gist_id: 'g1',
  offline_meta_week: JSON.stringify({ name: 'week', display_name: 'Week', path: 'structures/week.txt', modified_at: T0, size: 0, description: '', version: '1.0', icon: '📊' }),
  sync_status_week: JSON.stringify({ direction: 'none', lastSync: now, remoteHash: hashText('# Monday\n## Gym'), other: { source: 'remote', at: now } }),
  sync_other_week: JSON.stringify({ text: '# Monday\n## Gym\n## Swim', modified_at: now }),
})
const q = await phone.newPage()
q.on('pageerror', e => errors.push(e.message))
await q.goto(BASE + '/g/week')
await q.waitForSelector('.item-title')
check('phone: the footer banner shows, the header one is hidden', (await q.locator('.sync-banner--footer').isVisible()) && !(await q.locator('.sync-banner--header').isVisible()))
await q.locator('.sync-banner--footer .sync-banner-swap').tap()
await hasTitle(q, 'Swim')
check('phone: swap works', (await titles(q)).includes('Swim'))
await shot(q, 'sync-conflict-phone.png')

check('no page errors', !errors.length, errors.join(' | '))
await done(browser)
