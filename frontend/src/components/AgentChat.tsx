import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAgentChat } from '../hooks/useAgentChat'
import { useVoice } from '../hooks/useVoice'
import { useModalBackButton } from '../hooks/useModalBackButton'
import { useVisualViewportRect } from '../hooks/useVisualViewportRect'
import { useHighlights } from '../hooks/useHighlights'
import { usePanelContexts } from '../hooks/usePanelContext'
import { useViewOptions, DEPTHS } from '../hooks/useViewOptions'
import { useLongPress } from '../hooks/useLongPress'
import { useTheme } from '../context/ThemeContext'
import { useGraphs, getItemByPath } from '../hooks/useGraph'
import { useSyncManager, SyncAllResult, SyncPhase } from '../hooks/useSyncManager'
import { fetchStructure, lengthPrefs, serializeItemForAgent, serializeStructureForAgent } from '../api/localClient'
import AgentAccessGuide from './AgentAccessGuide'
import KeysPanel, { KeyKind } from './KeysPanel'
import { KeyIcon, MicIcon, SpeakerIcon } from './icons'
import { buildReadGraphs, buildReadView, labelsForAgent } from '../utils/readView'
import Notification from './Notification'

// The sync status mark: what it shows and says in each phase (see
// useSyncManager's SyncPhase).
const SYNC_GLYPH: Record<SyncPhase, string> = { off: '↻', idle: '✓', pending: '•', syncing: '↻', offline: '⊘', error: '!' }
const SYNC_LABEL: Record<SyncPhase, string> = {
  off: 'not connected', idle: 'up to date', pending: 'changes to sync', syncing: 'syncing', offline: 'offline', error: 'sync failed',
}

// Smallest the permanent bubble can be dragged down to — two different
// floors depending on whether the input row is part of the bubble's own
// layout right now (see .agent-chat-input-row's position:fixed/static
// toggle in App.css). Composing (.expanded): input row (~56px) + handle
// (~16px) + one line of an actual message (~34px, plus the messages-inner
// wrapper's own ~22px padding) ≈ 128px, rounded up a bit for safety so a
// single reply line is never clipped even at the floor. Idle: the bubble
// holds no input row at all (it lives in its own fixed bar at the bottom of
// the screen instead), so the same sum minus the input row's ~56px — just
// handle + one message line + padding ≈ 72px, +4 for the same safety
// margin — is enough, letting the bubble collapse noticeably smaller
// whenever there's nothing being composed.
const MIN_PANEL_HEIGHT_EXPANDED = 132
const MIN_PANEL_HEIGHT_IDLE = 76

// Minimum visual-viewport height drop, while composing, that counts as "a
// real on-screen keyboard opened" rather than noise (address-bar hide/show,
// rounding). Arbitrary but generous: real keyboards run 150-300+px tall, so
// this has wide margin against false positives while still comfortably
// catching the smallest keyboards (see keyboardOpen below).
const KEYBOARD_HEIGHT_THRESHOLD = 80

// Docked split-pane sizing (>=32rem — see .agent-chat-shell/.agent-chat-splitter
// in App.css). Below 60rem the split stacks (drag adjusts DOCK_HEIGHT
// instead of DOCK_WIDTH) since there isn't room to sit side-by-side at a
// readable width — except in landscape (a phone turned sideways), which
// gets the side-by-side treatment at any width >=32rem instead (see
// WIDE_SPLIT_QUERY below). No open/closed toggle state — dragging the splitter
// smoothly shrinks either side down to EDGE_GAP (see
// handleSplitterMove/setDockWidth/setDockHeight's clamping), never all the
// way to the literal edge — flush against the edge, the splitter itself
// would be sitting right at (or past) the edge of the viewport, too easy to
// lose and impossible to grab again. EDGE_GAP keeps a thin sliver of
// whichever side is "collapsed" always visible and always draggable.
// Must agree with App.css's own orientation-gated breakpoints for
// .app-body/.agent-chat-shell/.agent-chat-splitter: a landscape phone
// (32rem-60rem wide, short) gets the same side-by-side treatment as
// >=60rem, since there's plenty of width and little height to stack into.
const WIDE_SPLIT_QUERY = '(min-width: 60rem), (min-width: 32rem) and (max-width: 59.999rem) and (orientation: landscape)'
const SPLITTER_SIZE = 5
const EDGE_GAP = 32
const DEFAULT_DOCK_WIDTH = 380
const DEFAULT_DOCK_HEIGHT_RATIO = 0.45

// The message being typed, saved as it's typed so a closed tab or a sudden
// shutdown doesn't lose it. Text that looks like an API key or token is
// never saved (keys belong in the Keys panel, see utils/secrets.ts).
const DRAFT_KEY = 'agent-chat-draft'
const SECRET_LIKE_RE = /sk-ant-|ghp_|github_pat_/
function readDraft(): string {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? ''
  } catch {
    return ''
  }
}
function saveDraft(text: string) {
  try {
    if (text && !SECRET_LIKE_RE.test(text)) localStorage.setItem(DRAFT_KEY, text)
    else localStorage.removeItem(DRAFT_KEY)
  } catch { /* storage unavailable */ }
}

function readStoredSize(key: string, fallback: number) {
  const saved = Number(localStorage.getItem(key))
  return saved > 0 ? saved : fallback
}

// Persistent, app-wide chat surface (mounted once in App.tsx, so it survives
// navigation between the graphs list and any individual graph — "from
// within any view" per the App Features template). On mobile this is a
// PERMANENT top-anchored bubble (see .agent-chat-shell in App.css), but its
// height isn't fixed — it only occupies real screen space when something of
// its own is actually inside its flow (see visibleBubbleHeight below), and
// collapses to nothing otherwise so it never holds open blank space (e.g.
// before an API key is saved and idle). The whole input row (theme/depth/
// ctx/sync buttons + textarea + send), a single line tall, normally lives in
// its own `position: fixed` bar at the true bottom of the screen instead of
// the bubble's own flow — it stays a child of this component's JSX/DOM the
// whole time, never unmounted. That bar-vs-flow placement is a CSS toggle on
// `.agent-chat-input-row` keyed off `.keyboard-open` (see App.css), not
// focus alone: focusing the textarea sets `.expanded` immediately, but the
// row only actually moves once a real on-screen keyboard is detected
// (keyboardOpen below) covering the fixed bottom bar — otherwise (a resized-
// narrow desktop window, or a device whose keyboard doesn't pop up) the row
// stays put instead of jumping to the bubble and looking like it vanished.
// Once it does move, the view-buttons hide too (no room once composing).
// The hardware/gesture back button (and Escape) blur the textarea and undo
// all of this, via useModalBackButton below. Desktop keeps the original
// collapsed-bar / expanded-card toggle behavior (still keyed on `.expanded`
// directly, a different meaning of that class there), unaffected by any of
// this — see the `min-width: 32rem` overrides in App.css. Talks to the
// Claude API directly from the browser with the user's own key (see
// agentClient.ts), which can view, edit, and add items in the currently
// open graph via tools.
function AgentChat() {
  const {
    expanded, setExpanded, messages, isSending, activeTool, error,
    apiKey, saveKey, otherKey, saveOtherKey, settings, updateSettings, ready,
    sendMessage, stop, clearMessages,
  } = useAgentChat()
  const [draft, setDraft] = useState(readDraft)
  useEffect(() => saveDraft(draft), [draft])
  const messagesRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const queryClient = useQueryClient()

  const location = useLocation()
  // useParams() only sees params of the route it's nested inside — this
  // component is mounted as a sibling of <Routes> (see App.tsx) so it can
  // survive navigation instead of remounting per view, which means it sits
  // outside any <Route> match entirely. Pull graphName from the URL
  // directly instead, same shape GraphView.tsx itself assumes.
  const graphName = location.pathname.match(/^\/g\/([^/]+)/)?.[1]
  // Same queryKey shape as useGraph.ts's useStructure — shares its cache
  // entry when GraphView already has this graph loaded, instead of
  // duplicating the fetch. Gated on graphName so this never runs on the
  // graphs-list page (fetchStructure(undefined) would silently default to
  // a graph literally named "default").
  const { data: structure } = useQuery({
    queryKey: ['structure', graphName],
    queryFn: () => fetchStructure(graphName),
    enabled: Boolean(graphName),
  })
  const { data: graphs } = useGraphs()
  const { userHighlights, setAgentHighlights, setAgentDeletePending } = useHighlights(graphName)

  // Theme is a global toggle, relevant everywhere. Depth/note only make
  // sense with a graph open, so their buttons are gated on graphName below.
  const { toggleTheme } = useTheme()
  // Long-press to clear the persisted conversation and start fresh (see
  // useAgentChat's MESSAGES_KEY) — theme is the one view-button that's
  // always present regardless of where you are (depth/note are graph-only,
  // sync mostly graphs-list-only), so it's the natural home for an always-
  // available action. confirm() matches the same destructive-action pattern
  // GraphView.tsx's handleDeleteSelected already uses. Also clears any
  // agent highlight ring still showing — the agent only clears its own
  // highlights when it decides to (see highlight_items in agentClient.ts),
  // so wiping the conversation it came from without also clearing it would
  // leave an orphaned ring pointing at nothing.
  const themeLongPress = useLongPress(
    () => {
      if (!confirm('Clear the conversation? This can\'t be undone.')) return
      clearMessages()
      setAgentHighlights([])
    },
    toggleTheme,
  )
  const { depth, viewMode, minimalView, setDepth, setViewMode, setMinimalView } = useViewOptions()
  const depthLongPress = useLongPress(
    () => setDepth(0),
    () => setDepth(d => {
      const idx = (DEPTHS as readonly number[]).indexOf(d)
      return DEPTHS[(idx + 1) % DEPTHS.length]
    }),
  )
  const ctxLongPress = useLongPress(
    () => setMinimalView(v => !v),
    () => {
      if (minimalView) { setMinimalView(false); return }
      setViewMode(m => m === 'context' ? 'default' : 'context')
    },
  )

  // GitHub Gist sync. This is the one and only call of useSyncManager: it
  // runs the automatic sync (on open, after edits, on a timer) and its state
  // feeds the status mark in the compose row — a mark, not a button to
  // remember: tapping it syncs now, or opens the Keys panel's GitHub form
  // when there's no token yet. StructuresView shows the per-graph badges,
  // reading them via loadSyncStatus() rather than holding its own copy of
  // this hook's state.
  const { pat, phase, syncError, lastSyncAt, configure, syncAll } = useSyncManager(queryClient)
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'error' | 'syncing' } | null>(null)
  // The Keys panel (API key + GitHub token forms), and which form it focuses.
  const [keysPanel, setKeysPanel] = useState<KeyKind | null>(null)
  const [showAgentGuide, setShowAgentGuide] = useState(false)

  const showNotification = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ message, type })
    setTimeout(() => setNotification(null), type === 'error' ? 8000 : 3000)
  }

  // Same favicon-reflects-sync-state effect StructuresView used to own.
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (!link) return
    link.href = pat ? '/icon-colored.svg' : '/icon.svg'
  }, [pat])

  useModalBackButton(showAgentGuide, () => setShowAgentGuide(false))
  useModalBackButton(keysPanel !== null, () => setKeysPanel(null))

  const handleSyncClick = async () => {
    if (!pat) {
      setKeysPanel('github')
      return
    }
    const { error, pushed, pulled }: SyncAllResult = await syncAll()
    if (error) {
      showNotification(error, 'error')
    } else if (pushed === 0 && pulled === 0) {
      showNotification('Everything up to date')
    } else {
      const parts = []
      if (pushed) parts.push(`${pushed} pushed`)
      if (pulled) parts.push(`${pulled} pulled`)
      showNotification(`Synced — ${parts.join(', ')}`)
    }
  }

  // Tap syncs now; long-press opens the agent-access guide instead
  // (independent of connection state).
  const syncLongPress = useLongPress(() => setShowAgentGuide(true), handleSyncClick)
  // Always on the graphs list; inside a graph only while there is something
  // to say (changes on their way, syncing, offline, or a failure) — when all
  // is quiet the row stays uncluttered.
  const showSync = !graphName || (phase !== 'idle' && phase !== 'off')
  const syncTitle = phase === 'off'
    ? 'Connect GitHub to sync — long-press for agent access'
    : phase === 'error'
      ? `Sync failed: ${syncError ?? 'unknown error'} — tap to retry, long-press for agent access`
      : `Sync: ${SYNC_LABEL[phase]}${lastSyncAt ? ` (last ${new Date(lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : ''} — tap to sync now, long-press for agent access`

  const handleSavePat = async (token: string) => {
    configure(token, '')
    if (!token.trim()) return
    setKeysPanel(null)
    const { error, pushed, pulled } = await syncAll()
    if (error) {
      showNotification(error, 'error')
    } else if (pushed === 0 && pulled === 0) {
      showNotification('Connected — nothing to sync yet')
    } else {
      const parts = []
      if (pushed) parts.push(`${pushed} pushed`)
      if (pulled) parts.push(`${pulled} pulled`)
      showNotification(`Connected — ${parts.join(', ')}`)
    }
  }

  // Blurs the input (dismissing the keyboard on mobile) and marks composing
  // as done — on mobile that just brings the view-buttons row back, on
  // desktop it also collapses the card. Used by Escape, losing focus
  // entirely, and (via useModalBackButton) the hardware/gesture back button
  // — which is what makes "press back to dismiss the keyboard" also bring
  // the row back, since both go through this same path.
  const collapse = () => {
    inputRef.current?.blur()
    setExpanded(false)
  }

  useModalBackButton(expanded, collapse)

  // Only `height` is used — the visible area's height above any on-screen
  // keyboard, consulted for the permanent bubble's default size and as the
  // drag handle's max bound (see below). `top` isn't needed: the mobile
  // bubble is always position:fixed; top:0, no keyboard-relative
  // positioning left to compute.
  const { height } = useVisualViewportRect()

  // Draggable height of the permanent mobile bubble (desktop ignores this —
  // its CSS forces height:auto regardless, see App.css). Starts at the idle
  // floor (expanded is always false on mount, see useAgentChat) and stays
  // there until the user actually drags, after which it's remembered for
  // the rest of the session — composing/blurring no longer resets it, since
  // the bubble isn't collapsing/expanding anymore, just staying put like
  // the user set it. A fixed floor needs no viewport measurement to be
  // correct, unlike an earlier version of this that defaulted to a third of
  // the visible height and had to keep re-deriving that fraction as the
  // keyboard animated open/closed.
  const [panelHeight, setPanelHeight] = useState(MIN_PANEL_HEIGHT_IDLE)
  const hasDraggedRef = useRef(false)
  // Once the user has dragged, a shrinking viewport (keyboard opening,
  // rotation) can't leave the panel taller than the new visible area —
  // before any drag the panel just sits at its fixed floor, nothing to
  // reclamp.
  useEffect(() => {
    if (hasDraggedRef.current) setPanelHeight(h => Math.min(h, height))
  }, [height])

  // Real on-screen keyboard detection. Focusing the textarea isn't proof one
  // actually opened — a resized-narrow desktop browser window has no
  // keyboard at all, and on some devices/inputs it just doesn't show — so
  // moving the input row off the fixed bottom bar on focus alone made it
  // look like the row had simply vanished whenever no keyboard showed up to
  // explain the jump. idleHeightRef remembers the last visual-viewport
  // height seen while not composing; once composing, a real keyboard shows
  // up as that height shrinking by more than a trivial amount (address-bar
  // hide/show, rounding). Only then does .keyboard-open (App.css) move the
  // row into the bubble's own flow — otherwise it stays right on the fixed
  // bottom bar where the user tapped it, since there's nothing covering it.
  const idleHeightRef = useRef(height)
  useEffect(() => {
    if (!expanded) idleHeightRef.current = height
  }, [height, expanded])
  const keyboardOpen = expanded && idleHeightRef.current - height > KEYBOARD_HEIGHT_THRESHOLD

  // The bubble only needs to reserve real screen space when something of
  // its own actually sits inside its flow: messages (once a key is saved,
  // always in-flow regardless of keyboard state) or the input row after a
  // real keyboard has pulled it in (see keyboardOpen above). Before a key
  // is saved and idle/no-keyboard, neither is true — the row is off in its
  // own fixed bottom bar — so there's nothing to show up top and the bubble
  // collapses to nothing instead of holding open blank space.
  const visibleBubbleHeight = (ready || keyboardOpen) ? panelHeight : 0

  // The permanent mobile bubble is position:fixed, so it doesn't reserve
  // any space in normal page flow — GraphView/StructuresView's own content
  // still starts at the true top of the page and would render right
  // underneath it (covered) without this. Publishing the live height as a
  // CSS var (read via a mobile-only padding-top in App.css/StructuresView
  // .css) lets those pages push their own content down by exactly this
  // much, live, as the user drags the bubble bigger/smaller — rather than
  // wiring up cross-component React state for something purely presentational.
  // Desktop's CSS never references this var, so setting it unconditionally
  // (not gated on viewport width) is harmless there. useLayoutEffect (not
  // useEffect) so this is set before paint — otherwise there'd be a
  // one-frame flash of page content under the bubble before it gets
  // pushed down.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--agent-bubble-height', `${visibleBubbleHeight}px`)
  }, [visibleBubbleHeight])

  const dragStateRef = useRef<{ startY: number; startHeight: number } | null>(null)
  const handleResizeStart = (e: React.PointerEvent) => {
    // The handle itself isn't focusable, so without this the browser's
    // default mousedown-on-non-focusable-element behavior blurs the
    // textarea right as the drag starts — which fires handleContainerBlur
    // and collapses the panel out from under the drag before it can do
    // anything. preventDefault keeps focus (and expanded) exactly as-is.
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    hasDraggedRef.current = true
    dragStateRef.current = { startY: e.clientY, startHeight: panelHeight }
  }
  const handleResizeMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current
    if (!drag) return
    const next = drag.startHeight + (e.clientY - drag.startY)
    const floor = expanded ? MIN_PANEL_HEIGHT_EXPANDED : MIN_PANEL_HEIGHT_IDLE
    setPanelHeight(Math.min(Math.max(next, floor), height))
  }
  const handleResizeEnd = () => {
    dragStateRef.current = null
  }

  // Composing needs more room than idle (the input row joins the bubble's
  // own layout — see MIN_PANEL_HEIGHT_EXPANDED above), so a height the user
  // dragged down to while idle could be too short once they start typing.
  // Bump it up to the composing floor right when that happens; never
  // shrinks it back down on blur — a height the user deliberately set stays
  // put, exactly like normal (see hasDraggedRef's own comment above).
  useEffect(() => {
    if (expanded) setPanelHeight(h => Math.max(h, MIN_PANEL_HEIGHT_EXPANDED))
  }, [expanded])

  // Docked panel's own size (>=32rem only — mobile ignores these, see
  // panelHeight above). Two independent dimensions since row-split (wide)
  // and column-split (narrow) modes resize different axes; each keeps
  // whatever the user last dragged it to, persisted separately so switching
  // orientation by resizing the browser window doesn't lose either one.
  const [dockWidth, setDockWidthRaw] = useState(() => readStoredSize('agent-panel-width', DEFAULT_DOCK_WIDTH))
  const [dockHeight, setDockHeightRaw] = useState(() => readStoredSize('agent-panel-height', Math.round(window.innerHeight * DEFAULT_DOCK_HEIGHT_RATIO)))
  useEffect(() => { localStorage.setItem('agent-panel-width', String(dockWidth)) }, [dockWidth])
  useEffect(() => { localStorage.setItem('agent-panel-height', String(dockHeight)) }, [dockHeight])
  // Clamped to [EDGE_GAP, viewport - splitter - EDGE_GAP] on both ends —
  // see the module comment above for why neither side goes fully to 0.
  const setDockWidth = (w: number) => setDockWidthRaw(Math.min(Math.max(w, EDGE_GAP), window.innerWidth - SPLITTER_SIZE - EDGE_GAP))
  const setDockHeight = (h: number) => setDockHeightRaw(Math.min(Math.max(h, EDGE_GAP), window.innerHeight - SPLITTER_SIZE - EDGE_GAP))

  // Splitter drag (.agent-chat-splitter) — orientation is read fresh off
  // matchMedia at drag-start rather than tracked in state, since it only
  // matters for the duration of one drag and the CSS breakpoint is the
  // single source of truth for which axis is actually visible.
  const splitDragRef = useRef<{ axis: 'x' | 'y'; start: number; startSize: number } | null>(null)
  const handleSplitterDown = (e: React.PointerEvent) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const isWide = window.matchMedia(WIDE_SPLIT_QUERY).matches
    splitDragRef.current = isWide
      ? { axis: 'x', start: e.clientX, startSize: dockWidth }
      : { axis: 'y', start: e.clientY, startSize: dockHeight }
  }
  const handleSplitterMove = (e: React.PointerEvent) => {
    const drag = splitDragRef.current
    if (!drag) return
    // The panel sits after the splitter (to its right, or below it), so
    // dragging toward the panel (left/up) should grow it — hence the sign
    // flip on both axes.
    if (drag.axis === 'x') setDockWidth(drag.startSize - (e.clientX - drag.start))
    else setDockHeight(drag.startSize - (e.clientY - drag.start))
  }
  const handleSplitterUp = () => {
    splitDragRef.current = null
  }

  // What's on screen, as a labeled spoken script (see utils/readView.ts) —
  // read aloud by the read button, and its labels handed to the agent in
  // voice mode so "under b2" is meaningful.
  const readView = useMemo(() => {
    if (!graphName) return buildReadGraphs(graphs ?? [])
    const items = structure?.structure
    if (!items) return { script: 'Still loading.', labels: [] }
    const prefix = `/g/${graphName}`
    const remaining = location.pathname.startsWith(prefix) ? location.pathname.slice(prefix.length) : ''
    const path = remaining === '' || remaining === '/' ? '' : remaining.slice(1).replace(/\//g, '.')
    const item = path ? getItemByPath(structure, path) : null
    const visible = path ? (item?.children ?? {}) : items
    return buildReadView(visible, path, depth, viewMode === 'context')
  }, [graphName, structure, graphs, location.pathname, depth, viewMode])

  // What the page's extra panels show (see usePanelContext.ts).
  const panelContext = usePanelContexts(graphName)
  const viewContext = useMemo(() => {
    if (!graphName) {
      if (!graphs?.length) return 'The user is on the graphs list, which is empty.'
      return `The user is on the graphs list. Available graphs:\n${graphs.map(g => `- ${g.display_name} (${g.name})`).join('\n')}`
    }
    const items = structure?.structure
    if (!items) return `The user is inside the graph "${graphName}" (still loading).`

    const prefix = `/g/${graphName}`
    const remaining = location.pathname.startsWith(prefix) ? location.pathname.slice(prefix.length) : ''
    const path = remaining === '' || remaining === '/' ? '' : remaining.slice(1).replace(/\//g, '.')

    const item = path ? getItemByPath(structure, path) : null
    const base = item
      ? `The user is viewing "${item.title}" inside the graph "${graphName}":\n${serializeItemForAgent(path, item)}`
      : `The user is at the root of the graph "${graphName}":\n${serializeStructureForAgent(items)}`

    const withPanels = panelContext ? `${base}\n\n${panelContext}` : base
    if (!userHighlights.length) return withPanels
    const highlightLines = userHighlights.map(p => {
      const h = getItemByPath(structure, p)
      return `- ${p}${h ? ` ("${h.title}")` : ''}`
    })
    return `${withPanels}\n\nThe user has highlighted these items themselves:\n${highlightLines.join('\n')}`
  }, [graphName, structure, graphs, location.pathname, userHighlights, panelContext])

  useEffect(() => {
    messagesRef.current?.scrollTo({ top: messagesRef.current.scrollHeight })
  }, [messages])

  // Focus the message box once a key gets connected while expanded (e.g.
  // right after saving it in the key-setup form) — expanding otherwise
  // always originates FROM focusing the textarea, so no separate effect is
  // needed for that direction.
  useEffect(() => {
    if (expanded && ready) inputRef.current?.focus()
  }, [ready])

  // Telegram-style grow-with-content input, capped so it can't swallow the
  // whole panel.
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`
  }, [draft])

  // The open graph's preferred item lengths, passed along so the agent
  // writes titles/notes to fit them (see lengthGuidance in agentClient.ts).
  const graphMeta = graphs?.find(g => g.name === graphName)
  const lengths = lengthPrefs(graphMeta)
  // The graph's top-level budgets by kind, for the agent (see agentClient.ts).
  const budgets = { hours: graphMeta?.hours_budget, money: graphMeta?.money_budget, ...graphMeta?.budgets }

  // ── Voice mode ──────────────────────────────────────────────────────────
  // Hands-free conversation: listen for one utterance, send it, read the
  // reply aloud, listen again — until the mic button is tapped again, an
  // error happens, or a few turns pass in silence. Everything runs in the
  // browser's own speech engines (see useVoice.ts); the model just sees the
  // transcript as a normal message, with a note that it's being spoken to
  // (see VOICE_GUIDANCE in agentClient.ts).
  const [voiceMode, setVoiceMode] = useState(false)
  const voiceModeRef = useRef(false)
  const silentTurnsRef = useRef(0)
  const MAX_SILENT_TURNS = 3
  const handleSendRef = useRef<(text: string) => void>(() => {})

  const voice = useVoice({
    onInterim: text => { if (text) setDraft(text) },
    onTranscript: text => {
      silentTurnsRef.current = 0
      setDraft(text)
      handleSendRef.current(text)
    },
    onNoSpeech: () => {
      if (!voiceModeRef.current) return
      silentTurnsRef.current += 1
      if (silentTurnsRef.current >= MAX_SILENT_TURNS) {
        stopVoiceMode()
        showNotification('Voice mode ended — no speech heard.')
      } else {
        voice.startListening()
      }
    },
    onError: message => {
      stopVoiceMode()
      showNotification(message, 'error')
    },
  })

  const stopVoiceMode = () => {
    voiceModeRef.current = false
    setVoiceMode(false)
    voice.stopListening()
    voice.stopSpeaking()
  }
  const toggleVoiceMode = () => {
    if (voiceModeRef.current) {
      stopVoiceMode()
      return
    }
    if (!ready) {
      setKeysPanel(settings.provider === 'openai' ? 'model' : 'anthropic')
      return
    }
    // Some browsers (iOS Safari) only allow speech output that was first
    // triggered by a tap — this tap. An empty utterance unlocks it for the
    // replies that follow asynchronously.
    try { window.speechSynthesis?.speak(new SpeechSynthesisUtterance('')) } catch { /* unavailable */ }
    stopReading()
    voiceModeRef.current = true
    silentTurnsRef.current = 0
    setVoiceMode(true)
    if (isSending) stop()
    voice.startListening()
  }

  // Read-aloud of the current view (the second voice button). Independent
  // of the conversation: starting it ends voice mode, and vice versa.
  const [reading, setReading] = useState(false)
  const readingRef = useRef(false)
  const stopReading = () => {
    if (!readingRef.current) return
    readingRef.current = false
    setReading(false)
    voice.stopSpeaking()
  }
  const toggleRead = async () => {
    if (readingRef.current) {
      stopReading()
      return
    }
    if (voiceModeRef.current) stopVoiceMode()
    readingRef.current = true
    setReading(true)
    await voice.speak(readView.script)
    readingRef.current = false
    setReading(false)
  }

  // Without a usable provider yet, sending opens the Keys panel instead
  // (the draft stays put, ready to send once it's set up).
  const handleSend = async (text: string = draft) => {
    if (!text.trim() || isSending) return
    if (!ready) {
      setKeysPanel(settings.provider === 'openai' ? 'model' : 'anthropic')
      return
    }
    setDraft('')
    const labelNote = voiceModeRef.current ? labelsForAgent(readView.labels) : ''
    const reply = await sendMessage({
      text,
      viewContext: labelNote ? `${viewContext}\n\n${labelNote}` : viewContext,
      graphName,
      lengths,
      budgets,
      voice: voiceModeRef.current,
      onMutate: () => {
        queryClient.invalidateQueries({ queryKey: ['structure', graphName] })
        // GraphView keeps its own optimistic "localItems" snapshot that a
        // plain invalidation above doesn't reach (see GraphView.tsx's
        // agentMutationSignal) — bump it so an agent-driven edit/add actually
        // shows up on screen instead of only landing in localStorage.
        queryClient.setQueryData(['agent-mutation-signal', graphName], (n: number = 0) => n + 1)
      },
      onHighlight: setAgentHighlights,
      onDeletePending: setAgentDeletePending,
    })
    if (!voiceModeRef.current) return
    if (reply === null) {
      // The error is on screen; a spoken loop can't recover from it.
      stopVoiceMode()
      return
    }
    if (reply) await voice.speak(reply)
    if (voiceModeRef.current) voice.startListening()
  }
  handleSendRef.current = handleSend

  // Collapse when focus leaves the whole panel (not just the textarea) —
  // e.g. tapping Send, which lives in the same container, must NOT collapse
  // it mid-send. Same relatedTarget-containment check InlineItemEditor.tsx
  // uses for its own commit-on-blur.
  const handleContainerBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const nextFocused = e.relatedTarget as Node | null
    if (nextFocused && e.currentTarget.contains(nextFocused)) return
    setExpanded(false)
  }

  return (
    <>
    {/* Docked split-pane drag handle (>=32rem — see .agent-chat-splitter in
        App.css). Always rendered at that width, even when one side is
        dragged down to 0, so there's always something to drag back out
        with. Sits between .app-main and the shell in DOM order so flex
        places it right at their boundary; axis (width vs height) is purely
        CSS-driven by the same 60rem breakpoint handleSplitterDown reads via
        matchMedia. */}
    <div
      className="agent-chat-splitter"
      onPointerDown={handleSplitterDown}
      onPointerMove={handleSplitterMove}
      onPointerUp={handleSplitterUp}
      onPointerCancel={handleSplitterUp}
      title="Drag to resize"
    />
    <div
      className={`agent-chat-shell${expanded ? ' expanded' : ''}${keyboardOpen ? ' keyboard-open' : ''}`}
      style={{ height: visibleBubbleHeight, ...({ '--agent-panel-width': `${dockWidth}px`, '--agent-panel-height': `${dockHeight}px` } as React.CSSProperties) }}
      onBlur={handleContainerBlur}
    >
      {ready && (
        // The padding lives on the inner div, not this one — this outer
        // element is the flex item that needs to shrink to true zero when
        // the panel's dragged to MIN_PANEL_HEIGHT (see .agent-chat-messages
        // in App.css), and fixed padding can't be shrunk away by
        // min-height:0. Overflow from the (padded) inner content just
        // scrolls within this outer element instead of pushing the input
        // row/resize handle below it out of the panel.
        <div className="agent-chat-messages" ref={messagesRef}>
          <div className="agent-chat-messages-inner">
            {messages.length === 0 && !error && (
              <p className="agent-chat-empty">Ask, or tell it to edit or add items.</p>
            )}
            {messages.map((m, i) => {
              const isStreamingReply = m.role === 'assistant' && isSending && i === messages.length - 1
              return (
                <div key={i} className={`agent-chat-message ${m.role}`}>
                  {m.content || (isStreamingReply ? '…' : '')}
                  {isStreamingReply && activeTool && (
                    <div className="agent-chat-tool-use">Using {activeTool}…</div>
                  )}
                </div>
              )
            })}
            {error && <div className="agent-chat-error">{error}</div>}
          </div>
        </div>
      )}

      {/* Never unmounted — the textarea's DOM node (and its focus) must
          never be disturbed. Normally the WHOLE row — buttons + textbox +
          send — is pulled out via position:fixed into its own bar at the
          true bottom of the screen (see .agent-chat-input-row in App.css).
          It only rejoins the bubble's own flex flow at its bottom instead
          (.keyboard-open, position:static) once a real on-screen keyboard
          is actually detected covering that bottom bar (keyboardOpen
          above) — focus alone (.expanded) isn't enough, so a resized-narrow
          desktop window or a device whose keyboard doesn't pop up leaves
          the row right where the user tapped it. Once it does move, the
          view-buttons group hides too (CSS descendant selector off
          .keyboard-open) since there's no room for it there and it doesn't
          apply mid-chat anyway. Desktop ignores all of this — the row is
          always part of the collapsed-bar/expanded-card's own layout,
          unchanged from before (still keyed on .expanded there). */}
      <div className="agent-chat-input-row">
        <div className="agent-chat-toolbar">
        <div className="agent-chat-view-buttons">
          <button className="theme-toggle" {...themeLongPress} title="Toggle theme — long-press to clear the conversation" />
          {graphName && (
            <button
              className={`depth-toggle active${depth === 0 ? ' raw' : ''}`}
              {...depthLongPress}
              title={depth === 0 ? 'Raw view — tap to return, long-press elsewhere for Raw' : `Showing ${depth} levels — tap to cycle, long-press for Raw`}
            >{depth === 0 ? 'R' : depth}</button>
          )}
          {graphName && (
            <button
              className={`ctx-toggle${viewMode === 'context' ? ' active' : ''}${minimalView ? ' minimal' : ''}`}
              {...ctxLongPress}
              title={minimalView
                ? 'Minimal view — tap to return to normal'
                : `${viewMode === 'context' ? 'Note on' : 'Note off'} — tap to toggle, long-press for minimal view`}
            >N</button>
          )}
          {showSync && (
            <button
              className={`sync-toggle sync-toggle--${phase}${phase === 'syncing' ? ' spinning' : ''}${pat ? ' active' : ''}`}
              {...syncLongPress}
              title={syncTitle}
              aria-label={`Sync: ${SYNC_LABEL[phase]}`}
              data-phase={phase}
            >{SYNC_GLYPH[phase]}</button>
          )}
          {!graphName && (
            <button
              className={`keys-toggle${ready || pat ? ' active' : ''}`}
              onClick={() => setKeysPanel('anthropic')}
              title="API key and GitHub token"
              aria-label="Keys"
            >
              <KeyIcon />
            </button>
          )}
        </div>
        {voice.supported && (
          <div className="agent-chat-voice-buttons">
            <button
              type="button"
              className={`agent-chat-voice-btn agent-chat-read${reading ? ' active speaking' : ''}`}
              onClick={toggleRead}
              title={reading ? 'Stop reading' : 'Read what is on screen aloud, with labels (a, b, a1, a2…)'}
              aria-label={reading ? 'Stop reading' : 'Read the view aloud'}
              aria-pressed={reading}
            >
              <SpeakerIcon />
            </button>
            <button
              type="button"
              className={`agent-chat-voice-btn agent-chat-mic${voiceMode ? ' active' : ''}${voice.listening ? ' listening' : ''}${voice.speaking && !reading ? ' speaking' : ''}`}
              onClick={toggleVoiceMode}
              title={voiceMode ? 'Stop voice mode' : 'Talk instead of typing — replies are read aloud'}
              aria-label={voiceMode ? 'Stop voice mode' : 'Start voice mode'}
              aria-pressed={voiceMode}
            >
              <MicIcon />
            </button>
          </div>
        )}
        </div>
        <div className="agent-chat-compose">
        <textarea
          ref={inputRef}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onFocus={() => setExpanded(true)}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.preventDefault()
              collapse()
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              handleSend()
            }
          }}
          placeholder={reading
            ? 'Reading the view aloud…'
            : voiceMode
              ? (voice.listening ? 'Listening…' : voice.speaking ? 'Speaking…' : isSending ? 'Thinking…' : 'Voice mode')
              : 'Message AI…'}
          rows={1}
        />
        {isSending ? (
          <button className="agent-chat-send stop" onClick={stop} title="Stop">&#9632;</button>
        ) : (
          <button className="agent-chat-send" onClick={() => handleSend()} disabled={!draft.trim()} title={ready ? 'Send' : 'Set up a model in the Keys panel to chat'}>&#10148;</button>
        )}
        </div>
      </div>

      <div
        className="agent-chat-resize-handle"
        onPointerDown={handleResizeStart}
        onPointerMove={handleResizeMove}
        onPointerUp={handleResizeEnd}
        onPointerCancel={handleResizeEnd}
        title="Drag to resize"
      >
        <div className="agent-chat-resize-grip" />
      </div>
    </div>

    {notification && <Notification message={notification.message} type={notification.type} />}

    {keysPanel && (
      <KeysPanel
        focus={keysPanel}
        apiKey={apiKey}
        pat={pat}
        otherKey={otherKey}
        settings={settings}
        onSaveApiKey={(key) => { saveKey(key); if (key.trim()) setKeysPanel(null) }}
        onSavePat={handleSavePat}
        onSaveOtherKey={(key) => { saveOtherKey(key); if (key.trim()) setKeysPanel(null) }}
        onChangeSettings={updateSettings}
        onClose={() => setKeysPanel(null)}
      />
    )}

    {showAgentGuide && <AgentAccessGuide onClose={() => setShowAgentGuide(false)} />}
    </>
  )
}

export default AgentChat
