import { useEffect, useRef } from 'react'

const LONG_PRESS_MS = 500
// Matches useLongPress's own threshold — a hold that drifts this far before
// the timer fires is a scroll/swipe starting on the row, not a long-press.
const MOVE_CANCEL_PX = 10

export interface DragGestureCallbacks {
  onDragStart: (path: string) => void
  onDragMove: (clientX: number, clientY: number) => void
  onDrop: () => void
  onCancel: () => void
}

// Mobile's long-press-to-drag gesture for item rows. HTML5 native
// draggable/dragstart/dragover/drop never fire from touch input at all (a
// platform limitation, not something fixable here), so this is a separate,
// touch-driven path to the exact same reorder/nest machinery GraphView
// already built for desktop's mouse-based drag: it doesn't compute drop
// targets itself, just reports raw coordinates via onDragMove and lets the
// caller hit-test (GraphView already owns levelOneKeys/handleDrop/
// handleDropAtPath, the same functions the native path calls).
//
// Holding past LONG_PRESS_MS picks the item up. Anything shorter is left to
// the page: a swipe up or down scrolls natively (rows keep the page's
// touch-action: pan-y — the browser takes the gesture and sends
// pointercancel here), a sideways swipe goes to usePageSwipe, and a tap runs
// onTap if one is given and otherwise bubbles as an ordinary click (GraphView
// gives none: there a tap anywhere on a card opens the card, see Section.tsx's
// onCardTap).
//
// Same factory-of-handlers shape as useLongPressFactory (one shared
// timer/state since only one row can be mid-gesture at a time), for the
// same reason: called once per list, not once per row (rules of hooks rule
// out useDragGesture itself living inside a .map()).
export function useDragGestureFactory(callbacks: DragGestureCallbacks) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The hold fired during this gesture — kept until the next pointerdown so
  // the click that may follow the release is swallowed.
  const firedRef = useRef(false)
  // An item is being dragged right now (from the hold firing to release).
  const draggingRef = useRef(false)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const callbacksRef = useRef(callbacks)
  callbacksRef.current = callbacks

  // A drag still marked active when a new gesture begins was never released.
  const abandonStaleDrag = () => {
    if (!draggingRef.current) return
    draggingRef.current = false
    callbacksRef.current.onCancel()
  }

  // While an item is being dragged the page must not scroll under it: the
  // finger moves the item, not the list. Only a non-passive touchmove
  // listener can stop a native pan (preventDefault on pointermove can't),
  // and browsers only honor it before the pan has started — which holds
  // here, since the finger stayed put for LONG_PRESS_MS to start the drag.
  // Registered once, up front, rather than when a drag starts: iOS Safari
  // ignores a touchmove listener added in the middle of a touch.
  //
  // A drag whose release never reached the page (an OS gesture or app switch
  // took the touch — see the safety net in useGraphDragDrop.ts) would leave
  // this blocking every later scroll. So a new touch always ends it: a first
  // finger coming down means the old gesture is over, however it ended.
  useEffect(() => {
    const blockScroll = (e: TouchEvent) => {
      if (draggingRef.current && e.cancelable) e.preventDefault()
    }
    const newTouch = (e: TouchEvent) => {
      if (e.touches.length === 1) abandonStaleDrag()
    }
    document.addEventListener('touchmove', blockScroll, { passive: false })
    document.addEventListener('touchstart', newTouch, { passive: true })
    return () => {
      document.removeEventListener('touchmove', blockScroll)
      document.removeEventListener('touchstart', newTouch)
    }
  }, [])

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  // Release, cancel or leave: the gesture is over either way.
  const end = (finish: 'onDrop' | 'onCancel') => {
    clearTimer()
    const wasDragging = draggingRef.current
    draggingRef.current = false
    startRef.current = null
    if (wasDragging) callbacksRef.current[finish]()
  }

  function makeDragGestureHandlers(itemPath: string, onTap?: () => void) {
    return {
      onPointerDown: (e: React.PointerEvent) => {
        abandonStaleDrag()
        firedRef.current = false
        clearTimer()
        startRef.current = { x: e.clientX, y: e.clientY }
        // Explicit capture (same pattern as AgentChat.tsx's resize-handle
        // drag) rather than relying on implicit touch capture — some mobile
        // browsers don't reliably keep routing move/up/cancel to this same
        // element once the finger physically travels over sibling rows
        // during the drag, which silently drops the gesture before a real
        // drop ever fires. Hit-testing what's under the finger during the
        // drag itself is unaffected — handleTouchDragMove already does its
        // own elementFromPoint lookup off the event's coordinates, not off
        // which element the event happened to land on.
        e.currentTarget.setPointerCapture(e.pointerId)
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          firedRef.current = true
          draggingRef.current = true
          callbacksRef.current.onDragStart(itemPath)
        }, LONG_PRESS_MS)
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (draggingRef.current) {
          callbacksRef.current.onDragMove(e.clientX, e.clientY)
          return
        }
        const s = startRef.current
        if (!s) return
        // Moved before the hold fired: a swipe, not a long-press. A vertical
        // one the browser has usually claimed already (pointercancel); a
        // sideways one keeps arriving here and just must not turn into a drag.
        if (Math.abs(e.clientX - s.x) > MOVE_CANCEL_PX || Math.abs(e.clientY - s.y) > MOVE_CANCEL_PX) {
          clearTimer()
          startRef.current = null
        }
      },
      onPointerUp: () => end('onDrop'),
      onPointerLeave: () => end('onCancel'),
      onPointerCancel: () => end('onCancel'),
      onClick: (e: React.MouseEvent) => {
        // Swallow the click that follows a completed drag/long-press so it
        // doesn't also register as a tap (mirrors useLongPress) — marked
        // default-prevented too, for a card-level tap handler further up.
        if (firedRef.current) {
          e.preventDefault()
          firedRef.current = false
          return
        }
        onTap?.()
      },
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    }
  }

  return makeDragGestureHandlers
}
