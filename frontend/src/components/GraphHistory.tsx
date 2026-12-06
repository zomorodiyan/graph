import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { fetchStructureText, parseStructureText, serializeStructure } from '../api/localClient'
import type { StructureItem } from '../api/localClient'
import { getPAT, getGistId, fetchGistCommits, fetchGistRevision } from '../api/gistClient'
import { restoreVersion } from '../hooks/useSyncManager'
import { hashText } from '../utils/hash'

// A graph's earlier versions, read from the Gist's own revision history
// (GitHub keeps every write, the app's and an agent's alike), with a way to
// put one back. Restoring keeps the replaced text aside, so GraphView's
// banner can undo it.

interface GraphHistoryProps {
  graphName: string
  displayName: string
  onClose: () => void
  onRestored?: (when: string) => void
}

interface Version {
  version:      string
  committed_at: string
  by?:          string
  text:         string
  hash:         string
  items:        number
}

const PAGE = 20

// A revision's text as the app itself would write it, so a version an agent
// wrote with different spacing still reads as the same version.
const normalize = (text: string) => serializeStructure(parseStructureText(text)).trim()

function countItems(items: Record<string, StructureItem>): number {
  let n = 0
  for (const item of Object.values(items)) n += 1 + countItems(item.children ?? {})
  return n
}

function GraphHistory({ graphName, displayName, onClose, onRestored }: GraphHistoryProps) {
  const queryClient = useQueryClient()
  const [versions, setVersions] = useState<Version[]>([])
  const [currentHash, setCurrentHash] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const pageRef = useRef(0)
  // One load at a time (StrictMode's doubled mount effect, double taps).
  const loadingRef = useRef(false)
  // The text of the oldest version listed so far, so a run of identical
  // revisions that spans two pages still collapses into one row.
  const lastTextRef = useRef<string | null>(null)

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const load = async () => {
    if (loadingRef.current) return
    loadingRef.current = true
    const pat = getPAT()
    const gistId = getGistId()
    if (!pat || !gistId) {
      setError('Connect GitHub sync first — history lives in your Gist.')
      setLoading(false)
      loadingRef.current = false
      return
    }
    setLoading(true)
    setError(null)
    try {
      const page = pageRef.current + 1
      const [commits, current] = await Promise.all([
        fetchGistCommits(pat, gistId, page, PAGE),
        fetchStructureText(graphName),
      ])
      setCurrentHash(hashText(normalize(current)))
      const file = `${graphName}.txt`
      const revisions = await Promise.all(commits.map(async c => {
        const data = await fetchGistRevision(pat, gistId, c.version)
        const f = data.files[file]
        return { commit: c, text: f ? normalize(f.content ?? '') : null }
      }))
      // Newest first. A revision that left this graph's text as it was is
      // folded into the row of the revision that wrote that text, so each
      // row is one distinct version, dated when it was written.
      const rows: Version[] = []
      for (const { commit, text } of revisions) {
        if (text === null) continue
        if (text === lastTextRef.current) {
          const prev = rows[rows.length - 1]
          if (prev) { prev.version = commit.version; prev.committed_at = commit.committed_at; prev.by = commit.user?.login ?? undefined }
          continue
        }
        lastTextRef.current = text
        rows.push({
          version: commit.version,
          committed_at: commit.committed_at,
          by: commit.user?.login ?? undefined,
          text,
          hash: hashText(text),
          items: countItems(parseStructureText(text)),
        })
      }
      pageRef.current = page
      setVersions(v => [...v, ...rows])
      setMore(commits.length === PAGE)
    } catch (err) {
      setError((err as Error).message || String(err))
    } finally {
      setLoading(false)
      loadingRef.current = false
    }
  }

  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const restore = async (v: Version) => {
    setBusy(v.version)
    try {
      await restoreVersion(graphName, v.text, queryClient)
      onRestored?.(v.committed_at)
      onClose()
    } catch (err) {
      setError((err as Error).message || String(err))
      setBusy(null)
    }
  }

  const when = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal history-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={`History of ${displayName}`}>
        <div className="history-head">
          <h2>History — {displayName}</h2>
          <button type="button" className="history-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <p className="history-intro">Every version the Gist has seen, newest first. Restoring can be undone from the graph's page.</p>
        {error && <p className="history-error">{error}</p>}
        <ul className="history-list">
          {versions.map(v => {
            const current = v.hash === currentHash
            return (
              <li key={v.version} className={`history-row${current ? ' history-row--current' : ''}`} data-version={v.version}>
                <div className="history-row-head">
                  <button type="button" className="history-when" onClick={() => setOpen(open === v.version ? null : v.version)} aria-expanded={open === v.version}>
                    {when(v.committed_at)}
                  </button>
                  <span className="history-meta">{v.items} item{v.items === 1 ? '' : 's'}{v.by ? ` · ${v.by}` : ''}</span>
                  {current
                    ? <span className="history-current">current</span>
                    : <button type="button" className="history-restore" disabled={busy !== null} onClick={() => restore(v)}>{busy === v.version ? 'Restoring…' : 'Restore'}</button>}
                </div>
                {open === v.version && <pre className="history-preview">{v.text || '(empty)'}</pre>}
              </li>
            )
          })}
        </ul>
        {loading && <p className="history-loading">Loading…</p>}
        {!loading && !error && versions.length === 0 && <p className="history-loading">No versions of this graph on the Gist yet.</p>}
        {!loading && more && <button type="button" className="history-more" onClick={() => void load()}>Earlier versions</button>}
      </div>
    </div>
  )
}

export default GraphHistory
