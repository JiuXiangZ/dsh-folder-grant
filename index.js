/**
 * dsh-lightweight-roots — host wiring.
 *
 * Registers the two write-scope tools and restores a resumed session's
 * remembered grants before each model step. All decisions live in tools.js.
 */

import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import { createManager } from './tools.js'

/** Cordis plugin name. */
export const name = 'lightweight-roots'

/** Services used by the tools. */
export const inject = ['tools', 'sandboxPolicy', 'approval']

/**
 * Register the write-scope tools and the resume hook for this composition.
 * @param ctx - context providing tool registry, sandbox policy, and approval seam.
 */
export function apply(ctx) {
  const manager = createManager(ctx, { ToolArgsError, ToolContextUnavailableError })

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
