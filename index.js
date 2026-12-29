/**
 * dsh-folder-grant — host wiring.
 *
 * Registers the two write-scope tools and restores a resumed session's
 * remembered grants before each model step. All decisions live in tools.js.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import { capabilityProblem, createManager } from './tools.js'

/** Cordis plugin name. */
export const name = 'folder-grant'

/** Services used by the tools. */
export const inject = ['tools', 'sandboxPolicy', 'approval']

/**
 * Candidate spellings of the host data directory.
 *
 * The host process does not reliably carry DSH_HOME — the harness injects that
 * variable into shell children — so the installed package location decides it:
 * `<host home>/profiles/<profile>/node_modules/dsh-folder-grant`.
 * @returns candidate absolute paths, most specific first.
 */
function hostHomeCandidates() {
  const candidates = []
  const env = process.env.DSH_HOME
  if (typeof env === 'string' && env !== '') candidates.push(env)

  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (let depth = 0; depth < 8; depth++) {
    try {
      if (fs.existsSync(path.join(dir, 'profiles')) && fs.existsSync(path.join(dir, 'storages'))) {
        candidates.push(dir)
        break
      }
    } catch {
      // An unreadable parent cannot identify the host home; keep walking.
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  candidates.push(path.join(os.homedir(), '.dsh'))
  return candidates
}

/**
 * Write one JSON response.
 * @param res - the response.
 * @param status - HTTP status code.
 * @param body - JSON-serializable body.
 */
function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  })
  res.end(JSON.stringify(body))
}

/**
 * Read a small JSON request body.
 * @param req - the request.
 * @param limit - largest accepted body in bytes.
 * @returns the parsed body, or undefined when it is missing, too large, or not JSON.
 */
async function readJson(req, limit = 32 * 1024) {
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) return undefined
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return undefined
  }
}

/**
 * Register the write-scope tools and the resume hook for this composition.
 * @param ctx - context providing tool registry, sandbox policy, and approval seam.
 * @param config - plugin row config; `perWorkspace: false` remembers grants per session instead.
 */
export function apply(ctx, config = {}) {
  // A matching version can still lack a method. Registering the tools anyway
  // would leave a plugin that looks installed and changes nothing.
  const problem = capabilityProblem(ctx)
  if (problem !== null) {
    try {
      ctx.logger?.warn?.(`folder-grant: not activated — ${problem}`)
    } catch {
      // Logging must never take the host down.
    }
    return
  }

  const manager = createManager(
    ctx,
    { ToolArgsError, ToolContextUnavailableError },
    {
      hostHomes: hostHomeCandidates(),
      perWorkspace: config?.perWorkspace !== false,
      maxRoots: config?.maxRoots,
    },
  )

  ctx.effect(() => {
    const disposers = manager.definitions.map(definition => ctx.tools.register(defineTool(definition)))
    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* already disposed */ }
      }
    }
  })

  // The browser half lists, grants, and withdraws remembered grants through these three
  // exact routes. WebServer admits the request before the handler runs, so only
  // a live authenticated Peer reaches them; without a web server the plugin
  // stays host-only. `auth: 'required'` states that explicitly; it is also the
  // route default.
  ctx.inject(['webServer'], (sctx) => {
    sctx.effect(() => sctx.webServer.register({
      kind: 'exact',
      path: '/api/dsh-folder-grant/state',
      auth: 'required',
      handler: (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'POST required' })
          return
        }
        sendJson(res, 200, { ...manager.listScopes(), live: manager.liveSessions() })
      },
    }), 'folder-grant: state route')

    sctx.effect(() => sctx.webServer.register({
      kind: 'exact',
      path: '/api/dsh-folder-grant/grant',
      auth: 'required',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'POST required' })
          return
        }
        const body = await readJson(req)
        if (body === null || typeof body !== 'object'
          || typeof body.sessionId !== 'string' || typeof body.path !== 'string') {
          sendJson(res, 400, { error: 'expected {"sessionId": string, "path": string}' })
          return
        }
        try {
          const result = manager.grantToSession(body.sessionId, body.path)
          sendJson(res, 200, {
            ...result,
            ...manager.listScopes(),
            live: manager.liveSessions(),
          })
        } catch (error) {
          sendJson(res, 400, { error: error?.message ?? String(error) })
        }
      },
    }), 'folder-grant: grant route')

    sctx.effect(() => sctx.webServer.register({
      kind: 'exact',
      path: '/api/dsh-folder-grant/revoke',
      auth: 'required',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'POST required' })
          return
        }
        const body = await readJson(req)
        if (body === null || typeof body !== 'object' || typeof body.scope !== 'string') {
          sendJson(res, 400, { error: 'expected {"scope": string, "root"?: string}' })
          return
        }
        const root = typeof body.root === 'string' && body.root !== '' ? body.root : null
        sendJson(res, 200, { revoked: manager.revokeScope(body.scope, root) })
      },
    }), 'folder-grant: revoke route')
  })

  // A resumed session is a new Session object sharing the durable id, so the
  // in-memory grants are gone while the index still names them.
  ctx.on('agent/pre-step', async (payload, next) => {
    try {
      const session = payload?.agent?.session
      if (session !== undefined) manager.hydrate(session)
    } catch {
      // Cleanup and restoration must never block a model step.
    }
    return next()
  })
}
