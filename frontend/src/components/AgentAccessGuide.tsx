import { useEffect, useMemo, useState } from 'react'
import { getGistId } from '../api/gistClient'
// The skill and script are real files (src/agent/), bundled into this guide
// and also served as-is at <app URL>/agent/SKILL.md and /agent/gist.mjs (see
// the agent-files plugin in vite.config.ts), so an agent anywhere can fetch
// its own instructions.
import SKILL_MD from '../agent/SKILL.md?raw'
import GIST_MJS from '../agent/gist.mjs?raw'

interface AgentAccessGuideProps {
  onClose: () => void
}

// GitHub's own hosted MCP server, limited to its gists toolset — the way in
// for agents that can't run a shell (Claude.ai, phones, custom connectors).
export const GIST_MCP_URL = 'https://api.githubcopilot.com/mcp/x/gists'

const SETUP_COMMAND = `New-Item -ItemType Directory -Force -Path "$HOME\\.graph-agent" | Out-Null; @{ pat = (Get-Clipboard).Trim() } | ConvertTo-Json | Set-Content -Encoding utf8 "$HOME\\.graph-agent\\config.json"; if (Test-Path "$HOME\\.graph-agent\\config.json") { "Saved OK" } else { "FAILED" }`

// Where this deployment serves the skill (and the script next to it).
export function skillUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}agent/SKILL.md`, window.location.origin).href
}

interface Block { id: string; label: string; content: string; download?: string }

function AgentAccessGuide({ onClose }: AgentAccessGuideProps) {
  const [copiedBlock, setCopiedBlock] = useState<string | null>(null)
  const gistId = getGistId()

  const blocks = useMemo<Block[]>(() => {
    const skill = skillUrl()
    const anywhere = [
      `Connector (GitHub's MCP server, gists only): ${GIST_MCP_URL}`,
      `Gist id: ${gistId || '(connect sync first — the id appears here)'}`,
      `Instructions: ${skill}`,
      '',
      'Tell the agent:',
      `My graphs live in GitHub gist ${gistId || '<id>'} (description "Knowledge Graph Data"). Read ${skill} first — it explains the format and how to write back.`,
    ].join('\n')
    return [
      { id: 'anywhere', label: 'No shell needed (Claude.ai, then the phone app): add GitHub\'s MCP server as a custom connector (sign-in method: API key — your sync token, sent as Authorization: Bearer), then paste this into the chat', content: anywhere },
      { id: 'setup', label: 'With a shell: one-time setup — run in your own terminal (copy your token to the clipboard first)', content: SETUP_COMMAND },
      { id: 'skill', label: 'Save as ~/.claude/skills/graph/SKILL.md', content: SKILL_MD, download: 'SKILL.md' },
      { id: 'script', label: 'Save as ~/.claude/skills/graph/scripts/gist.mjs', content: GIST_MJS, download: 'gist.mjs' },
    ]
  }, [gistId])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const handleCopy = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content)
      setCopiedBlock(id)
      setTimeout(() => setCopiedBlock(null), 2000)
    } catch { /* clipboard unavailable — no-op */ }
  }

  const handleDownload = (filename: string, content: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal agent-guide-modal" onClick={e => e.stopPropagation()}>
        <h2>Let an agent edit your graphs</h2>
        <p className="agent-guide-intro">
          Any agent can read and edit these same graphs through your Gist — no new account.
          Agents that can't run a shell (Claude.ai, a phone, a custom connector) go through
          GitHub's own MCP server; coding agents on a computer use the script with the same
          token you use for sync. The skill is also served at{' '}
          <a href={skillUrl()} target="_blank" rel="noreferrer">{skillUrl()}</a>.
        </p>

        {blocks.map(block => (
          <div className="agent-guide-block" key={block.id} data-block={block.id}>
            <div className="agent-guide-block-header">
              <span>{block.label}</span>
              {block.download ? (
                <button
                  className="agent-guide-download-btn"
                  onClick={() => handleDownload(block.download!, block.content)}
                >
                  Download
                </button>
              ) : (
                <button
                  className="agent-guide-copy-btn"
                  onClick={() => handleCopy(block.id, block.content)}
                  title="Copy to clipboard"
                >
                  {copiedBlock === block.id ? <span className="copy-check">✔</span> : <span className="copy-handle" />}
                </button>
              )}
            </div>
            {!block.download && <pre className="agent-guide-code">{block.content}</pre>}
          </div>
        ))}

        <p className="agent-guide-caveat">
          Sync runs on its own. If you and an agent change the same graph between two
          syncs, the newer version is kept and the other is offered on that graph's page;
          earlier versions can be restored from the graph's History.
        </p>
      </div>
    </div>
  )
}

export default AgentAccessGuide
