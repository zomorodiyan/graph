import { useRef, useCallback } from 'react'

export const SWIPE_THRESHOLD = 50
export const SWIPE_VERTICAL_LIMIT = 75

// The item a swipe-left acts on: the row the finger started on. Section.tsx
// marks every row of the page's own item list — a title together with its
// note, at all three levels — with data-select-path. A start in the gaps
// between rows goes to the nearest row of the same card, so a swipe that
// starts anywhere on a card lands on one of its items; one that starts off
// every card (page background, the panels below the list, the raw view,
// which has no rows) lands on nothing.
//
// Looked up from the touch's coordinates, not the event's target: browsers
// snap a touch's target to the nearest tappable element within the finger's
// contact area (Chrome's touch adjustment), so a swipe that starts on a note
// right next to a chip would report that chip — some other item — as its
// target.
function rowPathAt(x: number, y: number): string | null {
  const under = document.elementFromPoint(x, y)
  const card = under?.closest('.items-grid .section-wrapper')
  if (!under || !card) return null
  const hit = under.closest<HTMLElement>('[data-select-path]')
  if (hit) return hit.dataset.selectPath ?? null
  let best: string | null = null
  let bestDistance = Infinity
  card.querySelectorAll<HTMLElement>('[data-select-path]').forEach(row => {
    const r = row.getBoundingClientRect()
    const distance = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom))
    if (distance < bestDistance) {
      bestDistance = distance
      best = row.dataset.selectPath ?? null
    }
  })
  return best
}

// One swipe gesture, anywhere on the graph page — not one listener per item
// (the previous design). Swipe right always navigates up the tree, whether
// it starts on an item or empty background space. Swipe left acts on the
// row it starts on (GraphView selects it — opening a card is a plain tap
// there, see Section.tsx's onCardTap), resolved via rowPathAt. The target
// is fixed at touchstart for the whole gesture (not re-resolved as the
// finger drifts), so a little wobble mid-swipe can't retarget it.
//
// Deliberately no live visual feedback (no translateX-follows-the-finger,
// no "armed" tint) — the bubbles stay put for the whole gesture and the
// action just fires on release past the threshold. Besides being the
// requested feel, this also means touchmove never calls setState: a swipe
// attempt used to re-render on every reported pixel of movement just to
// animate the slide, which is real work competing with the browser's own
// scroll handling on every frame of a normal vertical scroll too, since
// every touchmove on the page ran through this same handler.
//
// Attaches touchmove as a raw, non-passive native listener (via a callback
// `ref`) instead of React's onTouchMove prop, for the same reason the old
// per-item version did: React's delegated touchmove is passive, so
// preventDefault() inside it silently no-ops, and .graph-container
// (touch-action: pan-y, see App.css) needs that preventDefault to keep the
// browser's own direction-lock heuristic from grabbing a horizontal swipe
// before this ever sees the full gesture. preventDefault only fires once the gesture is
// actually trending horizontal (|deltaX| > deltaY) — calling it purely
// because deltaY hasn't yet crossed SWIPE_VERTICAL_LIMIT would also swallow
// the first ~75px of every ordinary vertical scroll, native momentum
// scrolling included, which is what was actually making list scrolling feel
// rough: every scroll attempt anywhere in the list used to fight the
// browser for its first several frames before finally being let through.
// isDragActive: polled fresh in touchmove/touchend (not just captured at
// touchstart) so a long-press that turns into a drag mid-gesture — the
// common case, since the drag only picks up after LONG_PRESS_MS — still gets
// caught. Once a drag is seen active, the swipe is abandoned outright
// (start.current cleared) rather than merely skipped for that one event, so
// touchend can't still fire a swipe from a stale start point after the drag
// itself has already ended.
export function usePageSwipe(onSwipeLeft: (path: string) => void, onSwipeRight: () => void, isDragActive: () => boolean = () => false) {
  const start = useRef<{ x: number; y: number; path: string | null } | null>(null)
  const callbacksRef = useRef({ onSwipeLeft, onSwipeRight, isDragActive })
  callbacksRef.current = { onSwipeLeft, onSwipeRight, isDragActive }

  const cleanupRef = useRef<(() => void) | null>(null)

  const ref = useCallback((maybeEl: HTMLDivElement | null) => {
    cleanupRef.current?.()
    cleanupRef.current = null
    if (!maybeEl) return
    // A fresh const, not the parameter itself — TS doesn't carry a
    // parameter's null-narrowing into nested function declarations (they
    // could in principle be invoked later, after further reassignment), so
    // the touch handlers below would otherwise still see `HTMLDivElement |
    // null`. A separately-bound const's narrowing does persist into them.
    const el = maybeEl

    function onTouchStart(e: TouchEvent) {
      if (e.touches.length !== 1) {
        start.current = null
        return
      }
      const t = e.touches[0]
      start.current = { x: t.clientX, y: t.clientY, path: rowPathAt(t.clientX, t.clientY) }
    }
    function onTouchMove(e: TouchEvent) {
      const s = start.current
      if (!s) return
      if (callbacksRef.current.isDragActive()) {
        start.current = null
        return
      }
      // A touchmove that can't be cancelled means the browser has taken the
      // gesture for its own scroll (or the finger landed on a page still
      // coasting from the last one). It's a scroll from here on, whatever
      // its sideways drift adds up to by the time the finger lifts — without
      // this, scrolling at a slant also went back a level or selected a row.
      if (!e.cancelable) {
        start.current = null
        return
      }
      const t = e.touches[0]
      const deltaX = t.clientX - s.x
      const deltaY = Math.abs(t.clientY - s.y)
      if (deltaY > SWIPE_VERTICAL_LIMIT) return // definitely a vertical scroll — let native pan-y handle it
      if (Math.abs(deltaX) <= deltaY) return // not (yet) trending horizontal — don't fight native scroll for an ordinary vertical drag
      if (e.cancelable) e.preventDefault()
    }
    function onTouchEnd(e: TouchEvent) {
      const s = start.current
      start.current = null
      if (!s) return
      if (callbacksRef.current.isDragActive()) return
      const t = e.changedTouches[0]
      const deltaX = t.clientX - s.x
      const deltaY = Math.abs(t.clientY - s.y)
      if (Math.abs(deltaX) > SWIPE_THRESHOLD && deltaY < SWIPE_VERTICAL_LIMIT) {
        const { onSwipeLeft: left, onSwipeRight: right } = callbacksRef.current
        if (deltaX < 0) { if (s.path) left(s.path) }
        else right()
      }
    }
    function onTouchCancel() {
      start.current = null
    }

    // touchmove is the only one that needs { cancelable } respected via
    // non-passive registration; the rest never call preventDefault and stay
    // passive so they never block native scroll/tap handling.
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchCancel, { passive: true })
    cleanupRef.current = () => {
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchCancel)
    }
  }, [])

  return { ref }
}
