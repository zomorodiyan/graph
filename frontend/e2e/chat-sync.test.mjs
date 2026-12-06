// The chat draft survives a reload; with GitHub unreachable the sync mark
// says so instead of staying quiet. Never contacts GitHub. (The sync mark's
// other states and automatic sync are covered by auto-sync.test.mjs.)
import { BASE, check, done, launch, seed } from './helpers.mjs'

const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
await ctx.route('https://api.github.com/**', r => r.abort())
await seed(ctx, { synced: { a: { title: 'A', children: {} } } }, {
  // An older version's localStorage token — moved into the session on first read.
  gist_pat: 'ghp_test',
  gist_id: 'g1',
})
const p = await ctx.newPage()
const errors = []
p.on('pageerror', e => errors.push(e.message))

// Draft
await p.goto(BASE + '/')
await p.waitForSelector('.agent-chat-input-row textarea')
await p.fill('.agent-chat-input-row textarea', 'remember this\nsecond line')
await p.reload()
await p.waitForSelector('.agent-chat-input-row textarea')
check('draft survives a reload', (await p.inputValue('.agent-chat-input-row textarea')) === 'remember this\nsecond line')
await p.fill('.agent-chat-input-row textarea', 'my key is sk-ant-abc123')
await p.reload()
await p.waitForSelector('.agent-chat-input-row textarea')
check('key-like text is not saved', (await p.inputValue('.agent-chat-input-row textarea')) === '' && (await p.evaluate(() => localStorage.getItem('agent-chat-draft'))) === null)

// GitHub unreachable: the automatic sync on open fails, and the mark says so
await p.waitForSelector('.agent-chat-input-row .sync-toggle[data-phase="error"]', { timeout: 8000 })
check('unreachable GitHub shows as a failed sync on the mark', (await p.textContent('.agent-chat-input-row .sync-toggle')).trim() === '!')
check('the token itself stayed in the session only', (await p.evaluate(() => [localStorage.getItem('gist_pat'), sessionStorage.getItem('gist_pat')])).join() === ',ghp_test')

check('no page errors', !errors.length, errors.join(' | '))
await done(browser)
