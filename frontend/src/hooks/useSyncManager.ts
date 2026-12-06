import { useState, useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import type { Structure } from '../api/localClient'
import {
  fetchGraphs as fetchLocalGraphs,
  fetchStructureText,
  importStructure,
  parseStructureText,
  getDeletedGraphs,
  clearDeletion,
  loadMeta,
  onLocalChange,
  notifyLocalChange,
} from '../api/localClient'
import {
  getPAT, getGistId, savePAT, saveGistId,
  findOrCreateGist, fetchGist, patchGist,
  META_FILE,
} from '../api/gistClient'
import type { GistGraphMeta } from '../api/gistClient'
import { hashText } from '../utils/hash'

export type SyncDirection = 'push' | 'pull' | 'none'

// Where the second version kept next to a graph came from (see
// GraphSyncStatus.other). 'remote' / 'local': the side that lost when both
// had changed since the last sync. 'before-restore' / 'restored': the two
// sides of a restore from the Gist's history (what the restore replaced, or
// what undoing it took out).
export type OtherSource = 'remote' | 'local' | 'before-restore' | 'restored'

export interface GraphSyncStatus {
  direction: SyncDirection
  lastSync:  string
  error?:    string
  // Hash (utils/hash.ts) of the graph's .txt on the Gist as this sync left
  // it — pushed, pulled or merely seen. A different hash next time means
  // someone else wrote the file, whatever the meta timestamps say.
  remoteHash?: string
  // Set while a second version of this graph is kept aside (sync_other_*)
  // for the user to swap to; cleared by dismissing or by the next conflict.
  other?: { source: OtherSource; at: string }
}

export interface OtherVersion {
  text:        string
  modified_at: string
}

export interface SyncAllResult {
  error: string | null
  pushed: number
  pulled: number
  statuses: Record<string, GraphSyncStatus>
}

// What the status mark shows: no token / all quiet / an automatic sync is
// due / running / no network / the last run failed.
export type SyncPhase = 'off' | 'idle' | 'pending' | 'syncing' | 'offline' | 'error'

// `queue`: if a run is in flight, run once more after it (see syncAll).
export interface SyncOptions { queue?: boolean }

// How long after the last local edit the automatic push runs, and how often
// the Gist is re-read for changes made elsewhere while the app is open.
const EDIT_DEBOUNCE_MS = 1500
const POLL_MS = 60_000

const STATUS_KEY = (name: string) => `sync_status_${name}`
const OTHER_KEY  = (name: string) => `sync_other_${name}`

export function loadSyncStatus(name: string): GraphSyncStatus | null {
  try {
    const raw = localStorage.getItem(STATUS_KEY(name))
    return raw ? (JSON.parse(raw) as GraphSyncStatus) : null
  } catch { return null }
}

export function loadOtherVersion(name: string): OtherVersion | null {
  try {
    const raw = localStorage.getItem(OTHER_KEY(name))
    return raw ? (JSON.parse(raw) as OtherVersion) : null
  } catch { return null }
}

// Whether a graph has changes the Gist doesn't have yet: never synced, last
// sync failed, or edited since. Read straight from localStorage, so it's
// current on every render.
export function hasUnsyncedChanges(name: string): boolean {
  const status = loadSyncStatus(name)
  if (!status || status.error) return true
  return new Date(loadMeta(name).modified_at) > new Date(status.lastSync)
}

function persistStatus(name: string, status: GraphSyncStatus) {
  localStorage.setItem(STATUS_KEY(name), JSON.stringify(status))
}

function saveOtherVersion(name: string, other: OtherVersion) {
  localStorage.setItem(OTHER_KEY(name), JSON.stringify(other))
}

function clearSyncStatus(name: string) {
  localStorage.removeItem(STATUS_KEY(name))
  localStorage.removeItem(OTHER_KEY(name))
}

// A change counter components subscribe to (status badges, the status mark,
// the conflict banner), bumped whenever a sync or a swap changes what's
// stored, so they re-read it.
let version = 0
const listeners = new Set<() => void>()
function bump() {
  version++
  listeners.forEach(l => l())
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useSyncVersion(): number {
  return useSyncExternalStore(subscribe, () => version)
}

// ── Swapping / restoring versions ────────────────────────────────────────────

const FLIP: Record<OtherSource, OtherSource> = {
  remote: 'local',
  local: 'remote',
  'before-restore': 'restored',
  restored: 'before-restore',
}

// Tells an open GraphView the graph changed from outside its own edits (the
// same signal the agent chat raises after its tool calls), once the fresh
// structure is in the query cache — a plain invalidation would leave the
// page's optimistic snapshot showing the old items.
async function announceExternalChange(name: string, queryClient: QueryClient) {
  await queryClient.refetchQueries({ queryKey: ['structure', name], exact: true })
  queryClient.setQueryData(['agent-mutation-signal', name], (n: number = 0) => n + 1)
}

// Replaces a graph's items with the given Markdown, keeping its metadata.
async function replaceGraphText(name: string, text: string, modifiedAt: string) {
  const meta = loadMeta(name)
  const structure: Structure = {
    metadata: { title: meta.display_name, description: meta.description, version: '1.0' },
    structure: parseStructureText(text),
  }
  await importStructure(name, structure, { modified_at: modifiedAt })
}

// Puts the kept-aside version in place of the current one, and keeps the
// current one aside instead — so a swap can always be swapped back. The
// graph counts as edited now, so the next sync pushes it.
export async function swapWithOther(name: string, queryClient: QueryClient): Promise<OtherSource | null> {
  const other = loadOtherVersion(name)
  const status = loadSyncStatus(name)
  if (!other || !status?.other) return null
  const meta = loadMeta(name)
  const currentText = (await fetchStructureText(name)).trim()
  const now = new Date().toISOString()
  await replaceGraphText(name, other.text, now)
  saveOtherVersion(name, { text: currentText, modified_at: meta.modified_at })
  const source = FLIP[status.other.source]
  persistStatus(name, { ...status, other: { source, at: now } })
  await announceExternalChange(name, queryClient)
  queryClient.invalidateQueries({ queryKey: ['graphs'] })
  notifyLocalChange(name)
  bump()
  return source
}

// Forgets the kept-aside version.
export function dismissOther(name: string) {
  const status = loadSyncStatus(name)
  localStorage.removeItem(OTHER_KEY(name))
  if (status?.other) {
    const rest: GraphSyncStatus = { direction: status.direction, lastSync: status.lastSync, remoteHash: status.remoteHash }
    if (status.error) rest.error = status.error
    persistStatus(name, rest)
  }
  bump()
}

// Replaces a graph with an earlier revision's text (see GraphHistory.tsx),
// keeping what it replaced aside so the restore can be undone.
export async function restoreVersion(name: string, text: string, queryClient: QueryClient) {
  const meta = loadMeta(name)
  const currentText = (await fetchStructureText(name)).trim()
  const now = new Date().toISOString()
  await replaceGraphText(name, text, now)
  saveOtherVersion(name, { text: currentText, modified_at: meta.modified_at })
  const status = loadSyncStatus(name) ?? { direction: 'none' as const, lastSync: new Date(0).toISOString() }
  persistStatus(name, { ...status, other: { source: 'before-restore', at: now } })
  await announceExternalChange(name, queryClient)
  queryClient.invalidateQueries({ queryKey: ['graphs'] })
  notifyLocalChange(name)
  bump()
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useSyncManager(queryClient: QueryClient) {
  const [isSyncing,  setIsSyncing]  = useState(false)
  const [syncError,  setSyncError]  = useState<string | null>(null)
  const [pending,    setPending]    = useState(false)
  const [online,     setOnline]     = useState(() => navigator.onLine)
  const [pat,        setPATState]   = useState(getPAT)
  const [gistId,     setGistIdState] = useState(getGistId)
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null)
  const runningRef = useRef<Promise<SyncAllResult> | null>(null)
  const againRef   = useRef(false)
  const timerRef   = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncAllRef = useRef<(opts?: SyncOptions) => Promise<SyncAllResult>>(async () => ({ error: null, pushed: 0, pulled: 0, statuses: {} }))

  const configure = useCallback((newPAT: string, newGistId: string) => {
    savePAT(newPAT)
    saveGistId(newGistId)
    setPATState(newPAT.trim())
    setGistIdState(newGistId.trim())
    setSyncError(null)
  }, [])

  const runSync = useCallback(async (): Promise<SyncAllResult> => {
    const token = getPAT()
    if (!token) {
      const msg = 'No GitHub token configured.'
      setSyncError(msg)
      return { error: msg, pushed: 0, pulled: 0, statuses: {} }
    }

    setIsSyncing(true)
    setSyncError(null)
    // Edits made while this run is in flight count as "after" it, so they are
    // never mistaken for synced.
    const startedAt = new Date().toISOString()

    try {
      // Find existing Gist or create one (works across devices with same token)
      const gid = await findOrCreateGist(token)
      setGistIdState(gid)

      // Fetch Gist and local graphs in parallel
      const [gistData, localGraphs] = await Promise.all([
        fetchGist(token, gid),
        fetchLocalGraphs(),
      ])

      const remoteMeta: Record<string, GistGraphMeta> = JSON.parse(
        gistData.files[META_FILE]?.content ?? '{}'
      )
      // When the Gist was last written, by anyone — stands in for the meta
      // timestamp a write from outside the app doesn't bump.
      const gistTime = new Date(gistData.updated_at).getTime() || 0
      const localMap   = new Map(localGraphs.map(g => [g.name, g]))
      const remoteNames = new Set(
        Object.keys(gistData.files)
          .filter(f => f.endsWith('.txt'))
          .map(f => f.slice(0, -4))
      )
      const allNames = new Set([...localMap.keys(), ...remoteNames])

      const newStatuses: Record<string, GraphSyncStatus> = {}
      const errors: string[] = []

      // Collect files to push in one PATCH call
      const filesToPatch: Record<string, { content: string } | null> = {}
      const updatedMeta: Record<string, GistGraphMeta> = { ...remoteMeta }
      let metaDirty = false
      const tombstonesToClear: string[] = []
      // Statuses wait until the PATCH has landed: a status that claims a push
      // the Gist never received would make the next run read the Gist's old
      // text as somebody else's change and pull it over the local edit.
      const pushedNames = new Set<string>()
      const gone: string[] = []

      const deletedGraphs = getDeletedGraphs()

      for (const name of allNames) {
        const local       = localMap.get(name)
        const remoteMeta_ = remoteMeta[name]
        const hasRemote   = remoteNames.has(name)
        const prev        = loadSyncStatus(name)
        const remoteText  = hasRemote ? (gistData.files[`${name}.txt`]?.content ?? '').trim() : ''
        let remoteHash    = hasRemote ? hashText(remoteText) : undefined

        let direction: SyncDirection = 'none'
        let error: string | undefined
        let other = prev?.other

        try {
          if (local && !hasRemote) {
            // Only local → push (skip if structure is empty)
            const content = (await fetchStructureText(name)).trim()
            if (content) {
              filesToPatch[`${name}.txt`] = { content }
              updatedMeta[name] = metaFrom(local)
              direction = 'push'
              remoteHash = hashText(content)
              pushedNames.add(name)
            }
          } else if (!local && hasRemote) {
            const deletedAt = deletedGraphs[name]
            const remoteTime = remoteMeta_?.modified_at
            const deletionWins = deletedAt && (!remoteTime || new Date(deletedAt) >= new Date(remoteTime))
            if (deletionWins) {
              // Deleted locally and deletion is newer → remove from Gist
              filesToPatch[`${name}.txt`] = null
              delete updatedMeta[name]
              tombstonesToClear.push(name)
              gone.push(name)
              continue
            } else {
              // Not deleted, or remote was updated after deletion → pull
              await pullGraph(name, remoteText, remoteMeta_, undefined, queryClient)
              if (deletedAt) tombstonesToClear.push(name) // remote won, clear stale tombstone
              direction = 'pull'
            }
          } else if (local && hasRemote) {
            const lt = new Date(local.modified_at).getTime()
            const rt = remoteMeta_ ? new Date(remoteMeta_.modified_at).getTime() : 0
            const remoteChanged = prev?.remoteHash !== undefined && prev.remoteHash !== remoteHash

            if (!remoteChanged) {
              if (lt > rt) {
                const content = (await fetchStructureText(name)).trim()
                if (content) {
                  filesToPatch[`${name}.txt`] = { content }
                  updatedMeta[name] = metaFrom(local)
                  direction = 'push'
                  remoteHash = hashText(content)
                  pushedNames.add(name)
                }
              } else if (rt > lt) {
                await pullGraph(name, remoteText, remoteMeta_, undefined, queryClient)
                direction = 'pull'
              }
            } else {
              // The file changed on the Gist since the last sync without the
              // app's own timestamp moving: an agent writing through GitHub's
              // API, or an edit on github.com. The Gist's last-write time
              // stands in for the timestamp that wasn't bumped.
              const remoteTime = Math.max(rt, gistTime)
              const stamp = new Date(remoteTime).toISOString()
              const localChanged = !prev || lt > new Date(prev.lastSync).getTime()
              if (!localChanged) {
                await pullGraph(name, remoteText, remoteMeta_, stamp, queryClient)
                direction = 'pull'
              } else {
                // Both sides changed. The later one wins, the other is kept
                // aside for the user to swap to (see GraphView's banner).
                const localText = (await fetchStructureText(name)).trim()
                if (lt >= remoteTime) {
                  filesToPatch[`${name}.txt`] = { content: localText }
                  updatedMeta[name] = metaFrom(local)
                  direction = 'push'
                  remoteHash = hashText(localText)
                  pushedNames.add(name)
                  saveOtherVersion(name, { text: remoteText, modified_at: stamp })
                  other = { source: 'remote', at: startedAt }
                } else {
                  saveOtherVersion(name, { text: localText, modified_at: local.modified_at })
                  other = { source: 'local', at: startedAt }
                  await pullGraph(name, remoteText, remoteMeta_, stamp, queryClient)
                  direction = 'pull'
                }
              }
              if (direction === 'pull' && rt < remoteTime) {
                // Record the time settled on, so both sides read as level next time.
                updatedMeta[name] = { ...(remoteMeta_ ?? metaFrom(local)), modified_at: stamp }
                metaDirty = true
              }
            }
          }
        } catch (err) {
          error = (err as Error).message || String(err)
          console.error(`[sync] ${name}:`, err)
          errors.push(`${name}: ${error}`)
        }

        newStatuses[name] = { direction, lastSync: startedAt, error, remoteHash, other }
      }

      // Single PATCH for all pushed graphs + updated meta
      if (Object.keys(filesToPatch).length > 0 || metaDirty) {
        filesToPatch[META_FILE] = { content: JSON.stringify(updatedMeta, null, 2) }
        try {
          await patchGist(token, gid, filesToPatch)
        } catch (err) {
          const msg = (err as Error).message || String(err)
          console.error('[sync] push:', err)
          errors.push(msg)
          // The pushes didn't land: keep those graphs' old statuses (still
          // unsynced), and keep their tombstones for the next run.
          for (const name of pushedNames) {
            const prev = loadSyncStatus(name)
            newStatuses[name] = { ...(prev ?? { direction: 'none', lastSync: new Date(0).toISOString() }), direction: 'none', error: msg }
          }
          tombstonesToClear.length = 0
          gone.length = 0
        }
      }
      for (const name of tombstonesToClear) clearDeletion(name)
      for (const name of gone) clearSyncStatus(name)
      for (const [name, status] of Object.entries(newStatuses)) persistStatus(name, status)

      queryClient.invalidateQueries({ queryKey: ['graphs'] })
      setLastSyncAt(new Date().toISOString())
      bump()

      const pushed = gone.length + Object.values(newStatuses).filter(s => s.direction === 'push' && !s.error).length
      const pulled = Object.values(newStatuses).filter(s => s.direction === 'pull' && !s.error).length

      if (errors.length) {
        const msg = errors.join('; ')
        setSyncError(msg)
        return { error: msg, pushed, pulled, statuses: newStatuses }
      }
      return { error: null, pushed, pulled, statuses: newStatuses }
    } catch (err) {
      const msg = (err as Error).message || String(err)
      console.error('[sync] fatal:', err)
      setSyncError(msg)
      return { error: msg, pushed: 0, pulled: 0, statuses: {} }
    } finally {
      setIsSyncing(false)
    }
  }, [queryClient])

  // One run at a time: a request while one is in flight shares its result.
  // A request made for an edit (`queue`) also queues one more run after it,
  // since the edit may have landed after the running one read the local
  // graphs; taps, timers and (in dev, StrictMode's doubled) mount runs just
  // share.
  const schedule = useCallback((delay: number) => {
    if (timerRef.current) clearTimeout(timerRef.current)
    setPending(true)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setPending(false)
      void syncAllRef.current({ queue: true })
    }, delay)
  }, [])

  const syncAll = useCallback((opts?: SyncOptions): Promise<SyncAllResult> => {
    if (runningRef.current) {
      if (opts?.queue) againRef.current = true
      return runningRef.current
    }
    const run = runSync().finally(() => {
      runningRef.current = null
      if (againRef.current) {
        againRef.current = false
        schedule(0)
      }
    })
    runningRef.current = run
    return run
  }, [runSync, schedule])
  syncAllRef.current = syncAll

  // Automatic sync, while there is a token: when the app opens or comes back
  // to the foreground, when the network returns, shortly after each local
  // edit, and on a timer so changes made elsewhere show up on their own.
  useEffect(() => {
    if (!pat) return
    const auto = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      void syncAllRef.current()
    }
    auto()
    const onVisibility = () => { if (document.visibilityState === 'visible') auto() }
    const onOnline = () => { setOnline(true); auto() }
    const onOffline = () => setOnline(false)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    const interval = setInterval(auto, POLL_MS)
    const unsubscribe = onLocalChange(() => schedule(EDIT_DEBOUNCE_MS))
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      clearInterval(interval)
      unsubscribe()
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
    }
  }, [pat, schedule])

  const phase: SyncPhase = !pat ? 'off'
    : isSyncing ? 'syncing'
    : !online ? 'offline'
    : pending ? 'pending'
    : syncError ? 'error'
    : 'idle'

  return { isSyncing, syncError, phase, pat, gistId, lastSyncAt, configure, syncAll }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function metaFrom(g: { display_name: string; description: string; icon: string; modified_at: string; title_length?: number; note_length?: number; hours_budget?: number; money_budget?: number; budgets?: Record<string, number> }): GistGraphMeta {
  return {
    display_name: g.display_name,
    description: g.description,
    icon: g.icon,
    modified_at: g.modified_at,
    ...(g.title_length !== undefined && { title_length: g.title_length }),
    ...(g.note_length !== undefined && { note_length: g.note_length }),
    ...(g.hours_budget !== undefined && { hours_budget: g.hours_budget }),
    ...(g.money_budget !== undefined && { money_budget: g.money_budget }),
    ...(g.budgets && Object.keys(g.budgets).length > 0 && { budgets: g.budgets }),
  }
}

async function pullGraph(
  name: string,
  content: string,
  meta: GistGraphMeta | undefined,
  modifiedAt: string | undefined,
  queryClient: QueryClient,
) {
  const structure: Structure = {
    metadata: {
      title:       meta?.display_name ?? name,
      description: meta?.description  ?? '',
      version:     '1.0',
    },
    structure: parseStructureText(content),
  }
  await importStructure(name, structure, {
    display_name: meta?.display_name,
    description:  meta?.description,
    icon:         meta?.icon,
    modified_at:  modifiedAt ?? meta?.modified_at,
    title_length: meta?.title_length,
    note_length:  meta?.note_length,
    hours_budget: meta?.hours_budget,
    money_budget: meta?.money_budget,
    budgets:      meta?.budgets,
  })
  await announceExternalChange(name, queryClient)
}
