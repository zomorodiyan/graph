// A graph's earlier versions come from the Gist's revision history: the
// History dialog (graph card → edit → History) lists distinct versions,
// previews one, restores it; the restore is pushed and can be undone from
// the graph's banner. Never contacts GitHub (see fakeGist.mjs).
import { BASE, check, done, launch, seed, shot, titles } from './helpers.mjs'
import { fakeGist } from './fakeGist.mjs'

const iso = minutesAgo => new Date(Date.now() - minutesAgo * 60e3).toISOString()
const T1 = iso(180), T2 = iso(120), T3 = iso(60)
const X = '# Monday\n## Gym\n'
const Y = '# Monday\n'

const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
const gist = await fakeGist(ctx, {
  files: { 'week.txt': X },
  meta: { week: { display_name: 'Week', description: '', icon: '📊', modified_at: T2 } },
  updatedAt: T3,
  commits: [
    { version: 'v3', committed_at: T3, user: { login: 'agent' }, change_status: { additions: 0, deletions: 0 } },
    { version: 'v2', committed_at: T2, user: { login: 'me' }, change_status: { additions: 1, deletions: 0 } },
    { version: 'v1', committed_at: T1, user: { login: 'me' }, change_status: { additions: 1, deletions: 0 } },
  ],
  revisions: {
    v3: { 'week.txt': X, '_graph_meta.json': '{}' },
    v2: { 'week.txt': X, '_graph_meta.json': '{}' },
    v1: { 'week.txt': Y, '_graph_meta.json': '{}' },
  },
})
await seed(ctx, {}, { gist_pat: 'ghp_test', gist_id: 'g1' })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', e => errors.push(e.message))
const hasTitle = text => p.waitForFunction(t => [...document.querySelectorAll('.item-title')].some(e => e.textContent.includes(t)), text, { timeout: 8000 })

await p.goto(BASE + '/')
await p.waitForSelector('.graph-card .graph-name:has-text("Week")', { timeout: 8000 })

// Open History from the graph's editor
await p.locator('.graph-card', { hasText: 'Week' }).locator('.card-edit-zone').click()
await p.waitForSelector('.graph-inline-edit')
await p.getByRole('button', { name: 'History' }).click()
await p.waitForSelector('.history-modal')
check('History opens over the editor', (await p.locator('.graph-inline-edit').count()) === 1)
await p.waitForSelector('.history-row', { timeout: 8000 })
await p.waitForFunction(() => !document.querySelector('.history-loading'))
const rows = await p.$$eval('.history-row', els => els.map(e => ({
  v: e.dataset.version,
  current: !!e.querySelector('.history-current'),
  restore: !!e.querySelector('.history-restore'),
  meta: e.querySelector('.history-meta').textContent.trim(),
})))
check('identical revisions fold into one row, dated when that text was written',
  rows.length === 2 && rows[0].v === 'v2' && rows[1].v === 'v1', JSON.stringify(rows))
check('the current version is marked, the earlier one can be restored', rows[0].current && !rows[0].restore && !rows[1].current && rows[1].restore)
check('rows count items and name the writer', rows[0].meta === '2 items · me' && rows[1].meta === '1 item · me', JSON.stringify(rows))
await p.locator('.history-row[data-version="v1"] .history-when').click()
check('a row opens its text', (await p.textContent('.history-row[data-version="v1"] .history-preview')).trim() === '# Monday')
await shot(p, 'history.png')

// Restore the earlier version
let from = gist.requests.length
await p.locator('.history-row[data-version="v1"] .history-restore').click()
await p.waitForSelector('.notification')
check('restore closes the dialog and says so', (await p.locator('.history-modal').count()) === 0 && (await p.textContent('.notification')).includes('Restored'))
const push = await gist.waitForPatch({ from, timeout: 8000 })
check('the restored version is pushed', push?.body.files['week.txt']?.content.trim() === '# Monday', JSON.stringify(push?.body))
// The editor is still open underneath; leave it without saving
await p.focus('.inline-edit-title')
await p.keyboard.press('Escape')
await p.waitForSelector('.graph-card .graph-name')
check('the graph is badged as having two versions', (await p.locator('.graph-card .sync-badge--conflict').count()) === 1)

// Undo from the graph's banner
await p.goto(BASE + '/g/week')
await p.waitForSelector('.item-title')
check('the graph is the earlier version', (await titles(p)).join() === 'Monday', (await titles(p)).join())
const banner = p.locator('.sync-banner--header')
check('the banner offers to undo', (await banner.getAttribute('data-source')) === 'before-restore' && (await banner.locator('.sync-banner-swap').textContent()) === 'Undo restore')
from = gist.requests.length
await banner.locator('.sync-banner-swap').click()
await hasTitle('Gym')
check('undo brings the replaced version back', (await titles(p)).includes('Gym') && (await banner.getAttribute('data-source')) === 'restored' && (await banner.locator('.sync-banner-swap').textContent()) === 'Redo restore')
const push2 = await gist.waitForPatch({ from, timeout: 8000 })
check('and pushes it', push2?.body.files['week.txt']?.content.includes('Gym'))

// History from the banner, without the token: says what's missing
await banner.locator('.sync-banner-btn', { hasText: 'History' }).click()
await p.waitForSelector('.history-modal')
check('the banner opens History too', await p.isVisible('.history-modal'))
await p.keyboard.press('Escape')
check('Escape closes it', (await p.locator('.history-modal').count()) === 0)

check('no page errors', !errors.length, errors.join(' | '))
await done(browser)
