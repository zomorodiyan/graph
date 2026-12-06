import path from 'path'
import { readFileSync } from 'fs'
import { defineConfig, loadEnv } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// The agent skill and script (src/agent/) served as-is at <base>agent/SKILL.md
// and <base>agent/gist.mjs — the same text the Agent access guide bundles and
// shows — so any agent can fetch its own instructions from the deployed app.
// Served by the dev server and emitted into the build.
const AGENT_FILES: Record<string, string> = {
  'agent/SKILL.md': 'src/agent/SKILL.md',
  'agent/gist.mjs': 'src/agent/gist.mjs',
}

function agentFiles(base: string): Plugin {
  const contentType = (served: string) =>
    served.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'text/javascript; charset=utf-8'
  return {
    name: 'agent-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]
        const served = Object.keys(AGENT_FILES).find(p => url === base + p)
        if (!served) return next()
        res.setHeader('Content-Type', contentType(served))
        res.end(readFileSync(path.resolve(__dirname, AGENT_FILES[served])))
      })
    },
    generateBundle() {
      for (const [served, src] of Object.entries(AGENT_FILES)) {
        this.emitFile({ type: 'asset', fileName: served, source: readFileSync(path.resolve(__dirname, src), 'utf8') })
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env  = loadEnv(mode, process.cwd(), '')
  const base = env.VITE_BASE_URL || '/'

  return {
    base,
    plugins: [
      react(),
      agentFiles(base),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          name: 'Graph Memory',
          short_name: 'Graph Memory',
          description: 'Your notes, plans and lists as a graph — offline, in the browser',
          theme_color: '#1a1a2e',
          background_color: '#1a1a2e',
          display: 'standalone',
          orientation: 'any',
          start_url: base,
          scope: base,
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png',     purpose: 'any'      },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png',     purpose: 'any maskable' },
            { src: 'icon.svg',     sizes: 'any',     type: 'image/svg+xml', purpose: 'any'      },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,svg,png}'],
          // The agent files are real files, not app routes: never answer a
          // navigation to them with the app shell.
          navigateFallbackDenylist: [/\/agent\//],
        },
      }),
    ],
    resolve: {
      alias: {
        '@api': path.resolve(__dirname, 'src/api/localClient.ts'),
      },
    },
  }
})
