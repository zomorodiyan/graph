import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { loadSyncStatus, loadOtherVersion, swapWithOther, dismissOther, useSyncVersion } from '../hooks/useSyncManager'
import type { OtherSource } from '../hooks/useSyncManager'

// Shown on a graph's page while sync keeps a second version of it aside:
// after both this device and the Gist changed it between two syncs (one
// version won, the other is a tap away), or after a restore from history
// (which can be undone the same way). Two copies render in GraphView, like
// the breadcrumb: one above the items at >=32rem, one at the end on phones.

interface SyncBannerProps {
  graphName: string
  variant: 'header' | 'footer'
  onHistory?: () => void
  onSwapped?: () => void
}

const TEXT: Record<OtherSource, { message: string; action: string }> = {
  remote:           { message: 'Changed here and on the Gist at the same time — kept this device\'s version.', action: 'Use the Gist\'s version' },
  local:            { message: 'Changed here and on the Gist at the same time — kept the Gist\'s version.', action: 'Use this device\'s version' },
  'before-restore': { message: 'Restored an earlier version.', action: 'Undo restore' },
  restored:         { message: 'Restore undone.', action: 'Redo restore' },
}

function SyncBanner({ graphName, variant, onHistory, onSwapped }: SyncBannerProps) {
  useSyncVersion()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const other = loadSyncStatus(graphName)?.other
  if (!other || !loadOtherVersion(graphName)) return null
  const text = TEXT[other.source]
  const when = new Date(other.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

  const swap = async () => {
    setBusy(true)
    try {
      await swapWithOther(graphName, queryClient)
      onSwapped?.()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`sync-banner sync-banner--${variant}`} role="status" data-source={other.source}>
      <span className="sync-banner-text">
        {text.message} <span className="sync-banner-when">{when}</span>
      </span>
      <span className="sync-banner-actions">
        <button type="button" className="sync-banner-btn sync-banner-swap" disabled={busy} onClick={swap}>{text.action}</button>
        {onHistory && <button type="button" className="sync-banner-btn" onClick={onHistory}>History</button>}
        <button type="button" className="sync-banner-btn sync-banner-dismiss" onClick={() => dismissOther(graphName)} aria-label="Dismiss" title="Forget the other version">✕</button>
      </span>
    </div>
  )
}

export default SyncBanner
