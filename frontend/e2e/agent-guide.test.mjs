// The agent skill and script are served at a fixed URL next to the app, and
// the Agent access guide (long-press the sync mark) shows the no-shell way
// in: GitHub's MCP connector, the gist id and that URL. Never contacts GitHub.
import { BASE, check, done, launch, seed, shot } from './helpers.mjs'

// Served files
const skill = await fetch(BASE + '/agent/SKILL.md')
const skillText = await skill.text()
check('SKILL.md is served as markdown', skill.ok && (skill.headers.get('content-type') ?? '').includes('markdown'), skill.headers.get('content-type'))
check('it explains the connector and both ways in', skillText.includes('api.githubcopilot.com/mcp/x/gists') && skillText.includes('update_gist') && skillText.includes('gist.mjs write'))
const script = await fetch(BASE + '/agent/gist.mjs')
check('gist.mjs is served', script.ok && (await script.text()).includes('node gist.mjs list'))

// The guide in the app
const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } })
await ctx.route('https://api.github.com/**', r => r.abort())
await seed(ctx, { week: { a: { title: 'A', children: {} } } }, { gist_id: 'g1' })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', e => errors.push(e.message))
await p.goto(BASE + '/')
await p.waitForSelector('.sync-toggle')
await p.locator('.sync-toggle').hover()
await p.mouse.down()
await p.waitForTimeout(700)
await p.mouse.up()
await p.waitForSelector('.agent-guide-modal')
check('long-pressing the mark opens the guide', await p.isVisible('.agent-guide-modal'))
const block = await p.textContent('.agent-guide-block[data-block="anywhere"] pre')
check('the no-shell block names the connector, the gist id and the skill URL',
  block.includes('https://api.githubcopilot.com/mcp/x/gists') && block.includes('Gist id: g1') && block.includes(BASE + '/agent/SKILL.md'), block)
check('the skill link points at the served file', (await p.getAttribute('.agent-guide-intro a', 'href')) === BASE + '/agent/SKILL.md')
check('the skill and script are still downloadable', (await p.locator('.agent-guide-download-btn').count()) === 2)
await shot(p, 'agent-guide.png')
await p.keyboard.press('Escape')
check('Escape closes it', (await p.locator('.agent-guide-modal').count()) === 0)

check('no page errors', !errors.length, errors.join(' | '))
await done(browser)
