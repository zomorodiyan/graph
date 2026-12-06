// GitHub Gist API client for offline sync.
// Each user has one private Gist: one .txt file per graph + one _meta.json.
// Auth: GitHub personal access token scoped to `gist` only.

import { readSecret, writeSecret } from '../utils/secrets'

const GITHUB_API = 'https://api.github.com'

export const PAT_KEY     = 'gist_pat'
export const GIST_ID_KEY = 'gist_id'
export const META_FILE   = '_graph_meta.json'

export interface GistGraphMeta {
  display_name: string
  description:  string
  icon:         string
  modified_at:  string
  // Optional preferred item title/note lengths (see GraphInfo in localClient.ts).
  title_length?: number
  note_length?:  number
  // Optional top-level budgets (see GraphInfo in localClient.ts): hours,
  // money, and any other unit by name.
  hours_budget?: number
  money_budget?: number
  budgets?: Record<string, number>
}

// The token is session-only (see utils/secrets.ts); the Gist id isn't secret.
export function getPAT():    string { return readSecret(PAT_KEY) }
export function getGistId(): string { return localStorage.getItem(GIST_ID_KEY) ?? '' }

export function savePAT(token: string) {
  writeSecret(PAT_KEY, token)
}

export function saveGistId(id: string) {
  const t = id.trim()
  if (t) localStorage.setItem(GIST_ID_KEY, t)
  else   localStorage.removeItem(GIST_ID_KEY)
}

function ghHeaders(pat: string): Record<string, string> {
  return {
    'Authorization':  `token ${pat}`,
    'Accept':         'application/vnd.github+json',
    'Content-Type':   'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

async function ghFetch(pat: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${GITHUB_API}${path}`, {
    ...init,
    headers: { ...ghHeaders(pat), ...(init?.headers ?? {}) },
  })
}

async function ghError(res: Response, fallback: string): Promise<never> {
  try {
    const json = await res.json()
    throw new Error(json.message ?? fallback)
  } catch (e) {
    if (e instanceof Error && e.message !== fallback) throw e
    throw new Error(`${fallback} (HTTP ${res.status})`)
  }
}

// From the app's original name ("Knowledge Graph") — it's how the existing
// Gist is found, so it stays as is.
export const GIST_DESCRIPTION = 'Knowledge Graph Data'

// Find the app's existing Gist or create a new one.
// Searches all user Gists so a second device auto-reconnects.
export async function findOrCreateGist(pat: string): Promise<string> {
  const stored = getGistId()
  if (stored) return stored

  // Search existing gists for one we already created
  const res = await ghFetch(pat, '/gists?per_page=100')
  if (!res.ok) await ghError(res, 'Failed to list gists')
  const list: Array<{ id: string; description: string }> = await res.json()
  const found = list.find(g => g.description === GIST_DESCRIPTION)
  if (found) {
    saveGistId(found.id)
    return found.id
  }

  // Nothing found — create a fresh one
  const createRes = await ghFetch(pat, '/gists', {
    method: 'POST',
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      public: false,
      files: { [META_FILE]: { content: '{}' } },
    }),
  })
  if (!createRes.ok) await ghError(createRes, 'Failed to create gist')
  const data = await createRes.json()
  saveGistId(data.id as string)
  return data.id as string
}

export interface GistFile {
  content?:   string
  truncated?: boolean
  raw_url?:   string
}

export interface GistData {
  id:         string
  files:      Record<string, GistFile>
  updated_at: string
}

// Fills in the content of files the API truncated, via their raw_url.
async function fillTruncated(files: Record<string, GistFile>) {
  await Promise.all(
    Object.entries(files).map(async ([name, file]) => {
      if (file.truncated && file.raw_url) {
        const raw = await fetch(file.raw_url)
        if (raw.ok) files[name].content = await raw.text()
      }
    })
  )
}

// The last copy fetched, with the ETag GitHub gave it: the next fetch asks
// "only if changed", and a 304 (not counted against the rate limit) reuses
// the copy. Sync runs often now, and most runs find nothing new.
let cached: { gistId: string; etag: string; data: GistData } | null = null

// Fetch all files from a Gist. Bypasses the browser's HTTP cache so a sync
// never reads a copy up to a minute old.
export async function fetchGist(pat: string, gistId: string): Promise<GistData> {
  const headers: Record<string, string> = {}
  if (cached?.gistId === gistId) headers['If-None-Match'] = cached.etag
  const res = await ghFetch(pat, `/gists/${gistId}`, { headers, cache: 'no-store' })
  if (res.status === 304 && cached?.gistId === gistId) return cached.data
  if (!res.ok) await ghError(res, 'Failed to fetch gist')
  const data: GistData = await res.json()
  await fillTruncated(data.files)
  const etag = res.headers.get('etag')
  cached = etag ? { gistId, etag, data } : null
  return data
}

// One entry of a Gist's revision history (GitHub keeps every write).
export interface GistCommit {
  version:      string
  committed_at: string
  change_status?: { total?: number; additions?: number; deletions?: number }
  user?: { login?: string } | null
}

// The revisions of a Gist, newest first, `perPage` at a time.
export async function fetchGistCommits(pat: string, gistId: string, page = 1, perPage = 30): Promise<GistCommit[]> {
  const res = await ghFetch(pat, `/gists/${gistId}/commits?per_page=${perPage}&page=${page}`, { cache: 'no-store' })
  if (!res.ok) await ghError(res, 'Failed to list gist history')
  const list: GistCommit[] = await res.json()
  return list.sort((a, b) => b.committed_at.localeCompare(a.committed_at))
}

// The files of a Gist as they were at one revision.
export async function fetchGistRevision(pat: string, gistId: string, version: string): Promise<GistData> {
  const res = await ghFetch(pat, `/gists/${gistId}/${version}`)
  if (!res.ok) await ghError(res, 'Failed to fetch gist revision')
  const data: GistData = await res.json()
  await fillTruncated(data.files)
  return data
}

// PATCH a Gist: pass null for a filename to delete it
export async function patchGist(
  pat: string,
  gistId: string,
  files: Record<string, { content: string } | null>,
): Promise<void> {
  const res = await ghFetch(pat, `/gists/${gistId}`, {
    method: 'PATCH',
    body: JSON.stringify({ files }),
  })
  if (!res.ok) await ghError(res, 'Failed to update gist')
}
