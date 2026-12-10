/**
 * Lightweight per-session extra writable roots for DeepSeek Harness.
 *
 * Adds one tool, `grant_write_dir`, that asks the human for approval and then
 * widens THIS session's workspace-write scope with one more directory.
 * It uses the harness's own per-session grant API — no provider replacement,
 * no new sandbox, no UI.
 */

import fs from 'node:fs'
import path from 'node:path'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'lightweight-roots'

/** Services used by the tool. */
export const inject = ['tools', 'sandboxPolicy', 'approval']

const NOTE = 'Grant is runtime-only for this session and its sandboxed file tools; '
  + 'on Windows sandboxed shell commands do not inherit it, and resuming or forking the session drops it.'

/**
 * Register the grant tool for this composition.
 * @param ctx - context providing tool registry, sandbox policy, and approval seam.
 */
export function apply(ctx) {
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
          note: {
            type: 'string',
            description: 'Platform and lifetime limits that apply to the grant.',
            required: true,
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.granted.length === 0
          ? `No directory granted (outcome: ${value.outcome}).`
          : `Granted write access to:\n${value.granted.join('\n')}\n\n${value.note}`,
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

      const outcome = await ctx.approval.request({
        agent,
        toolName: 'grant_write_dir',
        reason: typeof args.reason === 'string' && args.reason !== ''
          ? args.reason
          : `Allow this session to write files under ${real}`,
        signal: exec.signal,
      })

      if (outcome !== 'allowed-once') {
        return { outcome, granted: [], note: 'Nothing was granted, so the session still cannot write there.' }
      }

      ctx.sandboxPolicy.registerWritableRoot(agent.session, real)
      const policy = ctx.sandboxPolicy.resolve({ session: agent.session })
      const granted = [...(policy.additionalWritableRoots ?? [])]
      return { outcome, granted, note: NOTE }
    },
  }))
}
