/**
 * Lightweight per-session extra writable roots for DeepSeek Harness.
 *
 * Registers two tools that widen THIS session's workspace-write scope:
 *   grant_write_dir  — approval-gated grant of one directory
 *   revoke_write_dir — withdraw a grant made earlier in this session
 *
 * A granted directory that later disappears is revoked automatically before the
 * next model step: the sandbox derives its allow-list by stat-ing every extra
 * root and throwing when one is unreadable, so a dead grant would otherwise
 * break write/edit for the whole session.
 */

import fs from 'node:fs'
import path from 'node:path'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'lightweight-roots'

/** Services used by the tools. */
export const inject = ['tools', 'sandboxPolicy', 'approval']

const NOTE = 'Grant is runtime-only for this session and its sandboxed file tools; '
  + 'on Windows sandboxed shell commands do not inherit it, and resuming or forking the session drops it. '
  + 'If the directory disappears, the grant is revoked automatically before the next step.'

/** sessionId -> path -> { dispose, session }. Bounded by the plugin's own lifetime. */
const grants = new Map()

/**
 * Whether a granted path is still usable: an existing directory at the same physical spelling.
 * @param p - the path recorded when the grant was made.
 * @returns true when the grant can still be enforced.
 */
function stillValid(p) {
  try {
    if (!fs.statSync(p).isDirectory()) return false
    return fs.realpathSync.native(p) === p
  } catch {
    return false
  }
}

/**
 * Drop this session's grants that no longer resolve, or that belong to a superseded session object.
 * @param sessionId - the live session identity.
 * @param liveSession - the live session object, when known.
 * @returns the paths that were revoked.
 */
function pruneSession(sessionId, liveSession) {
  const entries = grants.get(sessionId)
  if (entries === undefined) return []
  const revoked = []
  for (const [p, entry] of entries) {
    const superseded = liveSession !== undefined && entry.session !== liveSession
    if (superseded || !stillValid(p)) {
      try { entry.dispose() } catch { /* already disposed */ }
      entries.delete(p)
      revoked.push(p)
    }
  }
  if (entries.size === 0) grants.delete(sessionId)
  return revoked
}

/** Prune every tracked session; used before each model step. */
function pruneAll() {
  for (const sessionId of [...grants.keys()]) pruneSession(sessionId)
}

/**
 * Register the write-scope tools for this composition.
 * @param ctx - context providing tool registry, sandbox policy, and approval seam.
 */
export function apply(ctx) {
  ctx.effect(() => {
    const disposers = [
      ctx.tools.register(defineTool({
        name: 'grant_write_dir',
        description:
          'Grant the current session write access to one additional directory outside its workspace. '
          + 'Requires explicit human approval. Affects only this session and only its file tools '
          + '(read, write, edit, glob, grep); sandboxed shell commands keep their original boundary. '
          + 'Nothing is granted when the human rejects the request.',
        parameters: {
          path: {
            type: 'string',
            description: 'Absolute path of an existing directory to make writable. Symlinks are rejected.',
            required: true,
          },
          reason: {
            type: 'string',
            description: 'Short explanation of why this directory is needed; shown in the approval prompt.',
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              outcome: {
                type: 'string',
                description: 'Approval outcome: allowed-once, rejected, cancelled, or unavailable.',
                required: true,
              },
              granted: {
                type: 'array',
                items: { type: 'string' },
                description: 'Extra writable roots in force after this call, empty when nothing was granted.',
                required: true,
              },
              revoked: {
                type: 'array',
                items: { type: 'string' },
                description: 'Stale grants withdrawn during this call because the directory disappeared.',
                required: true,
              },
              note: {
                type: 'string',
                description: 'Platform and lifetime limits that apply to the grant.',
                required: true,
              },
            },
          },
          render: (_args, value) => [{
            type: 'text',
            text: (value.granted.length === 0
              ? `No directory granted (outcome: ${value.outcome}).`
              : `Granted write access to:\n${value.granted.join('\n')}`)
              + (value.revoked.length === 0 ? '' : `\n\nRevoked stale grants: ${value.revoked.join(', ')}`)
              + `\n\n${value.note}`,
          }],
        },
        async execute(args, exec) {
          const agent = exec.agent
          if (agent === undefined) throw new ToolContextUnavailableError('grant_write_dir requires an agent session')

          const raw = typeof args.path === 'string' ? args.path.trim() : ''
          if (raw === '' || !path.isAbsolute(raw)) {
            throw new ToolArgsError(['path must be a non-empty absolute directory path'])
          }

          let real
          try {
            real = fs.realpathSync.native(raw)
          } catch {
            throw new ToolArgsError([`directory does not exist: ${raw}`])
          }
          if (fs.lstatSync(raw).isSymbolicLink()) {
            throw new ToolArgsError(['symlinked paths are rejected; pass the real directory instead'])
          }
          if (!fs.statSync(real).isDirectory()) {
            throw new ToolArgsError([`not a directory: ${raw}`])
          }

          const revoked = pruneSession(agent.session.id, agent.session)

          const outcome = await ctx.approval.request({
            agent,
            toolName: 'grant_write_dir',
            reason: typeof args.reason === 'string' && args.reason !== ''
              ? args.reason
              : `Allow this session to write files under ${real}`,
            signal: exec.signal,
          })

          if (outcome !== 'allowed-once') {
            const current = currentGrants(ctx, agent.session)
            return { outcome, granted: current, revoked, note: 'Nothing was granted, so the session still cannot write there.' }
          }

          const dispose = ctx.sandboxPolicy.registerWritableRoot(agent.session, real)
          let entries = grants.get(agent.session.id)
          if (entries === undefined) {
            entries = new Map()
            grants.set(agent.session.id, entries)
          }
          entries.set(real, { dispose, session: agent.session })

          return { outcome, granted: currentGrants(ctx, agent.session), revoked, note: NOTE }
        },
      })),

      ctx.tools.register(defineTool({
        name: 'revoke_write_dir',
        description:
          'Withdraw one directory previously granted by grant_write_dir in this session. '
          + 'Omitting the path withdraws every grant of this session. '
          + 'Use this when a directory is no longer needed, or when writes fail because a granted directory disappeared.',
        parameters: {
          path: {
            type: 'string',
            description: 'Absolute path of a previously granted directory; omit to withdraw every grant of this session.',
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              revoked: {
                type: 'array',
                items: { type: 'string' },
                description: 'Grants withdrawn by this call.',
                required: true,
              },
              granted: {
                type: 'array',
                items: { type: 'string' },
                description: 'Extra writable roots still in force after this call.',
                required: true,
              },
            },
          },
          render: (_args, value) => [{
            type: 'text',
            text: (value.revoked.length === 0
              ? 'Nothing was revoked.'
              : `Revoked:\n${value.revoked.join('\n')}`)
              + `\n\nRemaining grants: ${value.granted.length === 0 ? 'none' : value.granted.join(', ')}`,
          }],
        },
        execute(args, exec) {
          const agent = exec.agent
          if (agent === undefined) throw new ToolContextUnavailableError('revoke_write_dir requires an agent session')

          if (typeof args.path === 'string' && args.path !== '') {
            const real = fs.existsSync(args.path) ? fs.realpathSync.native(args.path) : path.resolve(args.path)
            const revoked = revokePaths(agent.session.id, [real])
            if (revoked.length === 0) {
              throw new ToolArgsError([`no grant recorded for this session at ${real}`])
            }
            return { revoked, granted: currentGrants(ctx, agent.session) }
          }

          const revoked = revokePaths(agent.session.id, undefined)
          return { revoked, granted: [] }
        },
      })),
    ]
    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* already disposed */ }
      }
    }
  })

  // The sandbox build its allow-list by stat-ing every extra root and throwing on the
  // first unreadable one, so a vanished directory must be withdrawn before enforcement.
  ctx.on('agent/pre-step', async (_payload, next) => {
    try { pruneAll() } catch { /* never block a step on cleanup */ }
    return next()
  })
}

/**
 * Revoke recorded grants of one session.
 * @param sessionId - the session whose grants are withdrawn.
 * @param only - the exact physical paths to withdraw, or undefined for every grant.
 * @returns the paths actually revoked.
 */
function revokePaths(sessionId, only) {
  const entries = grants.get(sessionId)
  if (entries === undefined) return []
  const targets = only ?? [...entries.keys()]
  const revoked = []
  for (const p of targets) {
    const entry = entries.get(p)
    if (entry === undefined) continue
    try { entry.dispose() } catch { /* already disposed */ }
    entries.delete(p)
    revoked.push(p)
  }
  if (entries.size === 0) grants.delete(sessionId)
  return revoked
}

/**
 * The extra roots currently in force for one session, as the policy sees them.
 * @param ctx - the plugin context owning the sandbox policy service.
 * @param session - the live session.
 * @returns the resolved additional writable roots.
 */
function currentGrants(ctx, session) {
  try {
    return [...(ctx.sandboxPolicy.resolve({ session }).additionalWritableRoots ?? [])]
  } catch {
    return []
  }
}
