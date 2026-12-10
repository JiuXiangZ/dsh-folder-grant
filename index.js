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
