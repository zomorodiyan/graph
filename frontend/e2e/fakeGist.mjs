// A stand-in for the slice of GitHub's API the app's sync uses, installed on
// a browser context with ctx.route so tests never reach GitHub. Keeps the
// gist's files in memory, applies PATCHes, serves ETags and 304s, serves a
// revision history, and records every request.
//
//   const gist = await fakeGist(ctx, { files: { 'week.txt': '# Monday' }, meta: { week: {...} } })
//   gist.setFile('week.txt', '# Monday\n\n## Swim', isoTime)   // "an agent wrote"
//   await gist.waitForPatch()                                   // the app pushed
//   gist.requests, gist.patches()

const DESCRIPTION = 'Knowledge Graph Data'
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, accept, content-type, if-none-match, x-github-api-version',
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
  'access-control-expose-headers': 'ETag',
}

export async function fakeGist(ctx, { id = 'g1', files = {}, meta = null, updatedAt = new Date().toISOString(), commits = [], revisions = {} } = {}) {
  const state = {
    id,
    updatedAt,
    version: 1,
    files: { ...files },
    commits,
    revisions,
    requests: [],
    fail: null, // { status, message } → every request fails with it
  }
  if (meta) state.files['_graph_meta.json'] = JSON.stringify(meta, null, 2)

  const etag = () => `"v${state.version}"`
  const fileEntries = f => Object.fromEntries(Object.entries(f).map(([name, content]) => [name, { filename: name, content, truncated: false, raw_url: `https://gist.githubusercontent.com/x/${state.id}/raw/${name}` }]))
  const gistJson = () => ({ id: state.id, description: DESCRIPTION, updated_at: state.updatedAt, files: fileEntries(state.files) })
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { ...CORS, etag: etag() }, body: JSON.stringify(body) })

  await ctx.route('https://api.github.com/**', async route => {
    const req = route.request()
    const method = req.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const url = new URL(req.url())
    const headers = await req.allHeaders()
    const rec = { method, path: url.pathname, search: url.search, headers, body: null, status: 200 }
    if (method === 'PATCH' || method === 'POST') {
      try { rec.body = JSON.parse(req.postData() ?? 'null') } catch { rec.body = req.postData() }
    }
    state.requests.push(rec)
    if (state.fail) {
      rec.status = state.fail.status
      return route.fulfill({ status: state.fail.status, contentType: 'application/json', headers: CORS, body: JSON.stringify({ message: state.fail.message }) })
    }
    const p = url.pathname
    if (method === 'GET' && p === '/gists') return json(route, [{ id: state.id, description: DESCRIPTION }])
    if (method === 'GET' && p === `/gists/${state.id}`) {
      if (headers['if-none-match'] === etag()) {
        rec.status = 304
        return route.fulfill({ status: 304, headers: { ...CORS, etag: etag() } })
      }
      return json(route, gistJson())
    }
    if (method === 'PATCH' && p === `/gists/${state.id}`) {
      for (const [name, f] of Object.entries(rec.body?.files ?? {})) {
        if (f === null) delete state.files[name]
        else state.files[name] = f.content
      }
      state.version++
      state.updatedAt = new Date().toISOString()
      return json(route, gistJson())
    }
    if (method === 'GET' && p === `/gists/${state.id}/commits`) return json(route, state.commits)
    const rev = p.match(new RegExp(`^/gists/${state.id}/([^/]+)$`))
    if (method === 'GET' && rev && state.revisions[rev[1]]) {
      return json(route, { id: state.id, updated_at: state.updatedAt, files: fileEntries(state.revisions[rev[1]]) })
    }
    rec.status = 404
    return route.fulfill({ status: 404, contentType: 'application/json', headers: CORS, body: JSON.stringify({ message: 'Not Found' }) })
  })

  // "Someone else wrote this file" — a new version, the meta file untouched.
  state.setFile = (name, content, at) => {
    state.files[name] = content
    state.version++
    state.updatedAt = at ?? new Date().toISOString()
  }
  state.meta = () => JSON.parse(state.files['_graph_meta.json'] ?? '{}')
  state.gets = () => state.requests.filter(r => r.method === 'GET' && r.path === `/gists/${state.id}`)
  state.patches = () => state.requests.filter(r => r.method === 'PATCH')
  // Resolves with the first request matching `pred` recorded at index >= from.
  state.waitFor = async (pred, { from = 0, timeout = 6000 } = {}) => {
    const t0 = Date.now()
    while (Date.now() - t0 < timeout) {
      const hit = state.requests.slice(from).find(pred)
      if (hit) return hit
      await new Promise(r => setTimeout(r, 100))
    }
    return null
  }
  state.waitForPatch = (opts) => state.waitFor(r => r.method === 'PATCH', opts)
  state.waitForGet = (opts) => state.waitFor(r => r.method === 'GET' && r.path === `/gists/${state.id}`, opts)
  return state
}

// Same hash as src/utils/hash.ts, for seeding sync statuses.
export function hashText(text) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
