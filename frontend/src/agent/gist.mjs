#!/usr/bin/env node
// Reads/writes the same GitHub Gist the Graph Memory app syncs to.
// Config (PAT + cached gist id) lives in ~/.graph-agent/config.json — created
// by the user directly (see SKILL.md), never written by this script from a
// value passed on argv/stdin, so the token never has to pass through chat.

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const CONFIG_PATH = join(homedir(), '.graph-agent', 'config.json')
const GITHUB_API = 'https://api.github.com'
// The app's original name — kept so existing Gists are still found.
const GIST_DESCRIPTION = 'Knowledge Graph Data'
const META_FILE = '_graph_meta.json'

function loadConfig() {
  if (!existsSync(CONFIG_PATH)) {
    throw new Error(`No config at ${CONFIG_PATH}. Create it with { "pat": "<your gist-scoped token>" } first — see SKILL.md.`)
  }
  return JSON.parse(readFileSync(CONFIG_PATH, 'utf8').replace(/^﻿/, ''))
}

function saveConfig(cfg) {
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2))
}

function headers(pat) {
  return {
    Authorization: `token ${pat}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

async function ghFetch(pat, path, init) {
  const res = await fetch(`${GITHUB_API}${path}`, { ...init, headers: { ...headers(pat), ...(init?.headers ?? {}) } })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try { msg = (await res.json()).message ?? msg } catch {}
    throw new Error(msg)
  }
  return res
}

async function resolveGistId(cfg) {
  if (cfg.gistId) return cfg.gistId
  const res = await ghFetch(cfg.pat, '/gists?per_page=100')
  const list = await res.json()
  const found = list.find(g => g.description === GIST_DESCRIPTION)
  if (!found) throw new Error(`No gist found with description "${GIST_DESCRIPTION}" — open the app once and connect sync first.`)
  cfg.gistId = found.id
  saveConfig(cfg)
  return cfg.gistId
}

async function fetchGist(cfg) {
  const gistId = await resolveGistId(cfg)
  const res = await ghFetch(cfg.pat, `/gists/${gistId}`)
  const data = await res.json()
  await Promise.all(Object.entries(data.files).map(async ([name, file]) => {
    if (file.truncated && file.raw_url) {
      const raw = await fetch(file.raw_url)
      if (raw.ok) data.files[name].content = await raw.text()
    }
  }))
  return { gistId, data }
}

async function patchGist(cfg, gistId, files) {
  await ghFetch(cfg.pat, `/gists/${gistId}`, { method: 'PATCH', body: JSON.stringify({ files }) })
}

function graphNames(files) {
  return Object.keys(files).filter(f => f.endsWith('.txt')).map(f => f.slice(0, -4))
}

async function cmdList(cfg) {
  const { data } = await fetchGist(cfg)
  const meta = JSON.parse(data.files[META_FILE]?.content ?? '{}')
  for (const name of graphNames(data.files)) {
    const m = meta[name]
    // Preferred item lengths (characters) — the app's defaults unless the
    // user set their own for this graph. See "Preferred lengths" in SKILL.md.
    const lengths = `title ≤ ${m?.title_length ?? 40}, note ≤ ${m?.note_length ?? 200}`
    // Top-level budgets, when set (see "Value tags and budgets" in SKILL.md):
    // hours, money, then any other unit.
    const budget = [
      m?.hours_budget !== undefined && `${m.hours_budget}h`,
      m?.money_budget !== undefined && `$${m.money_budget}`,
      ...Object.entries(m?.budgets ?? {}).map(([unit, n]) => `${n}${unit}`),
    ].filter(Boolean).join(', ')
    console.log(`${name}${m ? `  — ${m.display_name} (modified ${m.modified_at})` : ''}  [${lengths}]${budget ? `  [budget ${budget}]` : ''}`)
  }
}

async function cmdRead(cfg, name) {
  const { data } = await fetchGist(cfg)
  const file = data.files[`${name}.txt`]
  if (!file) throw new Error(`No graph named "${name}" in the gist.`)
  process.stdout.write(file.content ?? '')
}

async function cmdWrite(cfg, name, content) {
  const { gistId, data } = await fetchGist(cfg)
  const exists = graphNames(data.files).includes(name)
  const meta = JSON.parse(data.files[META_FILE]?.content ?? '{}')
  const now = new Date().toISOString()
  meta[name] = {
    ...(meta[name] ?? {}),
    display_name: meta[name]?.display_name ?? name,
    description: meta[name]?.description ?? '',
    icon: meta[name]?.icon ?? '',
    modified_at: now,
  }
  await patchGist(cfg, gistId, {
    [`${name}.txt`]: { content: content.trim() + '\n' },
    [META_FILE]: { content: JSON.stringify(meta, null, 2) },
  })
  console.log(`${exists ? 'Updated' : 'Created'} "${name}", stamped modified_at=${now}`)
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  const cfg = loadConfig()

  if (cmd === 'list') return cmdList(cfg)
  if (cmd === 'read') return cmdRead(cfg, rest[0])
  if (cmd === 'write') {
    const name = rest[0]
    const content = rest[1] && rest[1] !== '-' ? readFileSync(rest[1], 'utf8') : readFileSync(0, 'utf8')
    return cmdWrite(cfg, name, content)
  }
  console.error('Usage:\n  node gist.mjs list\n  node gist.mjs read <name>\n  node gist.mjs write <name> [<file>|-]')
  process.exit(1)
}

// exitCode rather than exit(): on Windows, Node 24 asserts when exit() runs
// while a failed fetch's handle is still closing.
main().catch(err => { console.error('Error:', err.message); process.exitCode = 1 })
