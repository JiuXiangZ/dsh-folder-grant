/**
 * Pure logic for dsh-folder-grant: path policy, the per-session grant
 * registry, and the persisted index.
 *
 * This module imports only Node built-ins, so it can be tested outside the
 * harness host. `index.js` supplies the host services and the real error
 * classes.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Maximum directories one session may hold grants for. */
export const MAX_ROOTS_PER_SESSION = 16

const STORE_VERSION = 2

/**
 * The host data directory as this process can name it, for the store path.
 * The host process does not necessarily carry DSH_HOME — that variable is
 * injected into shell children — so fall back to the conventional location.
 * @returns an absolute path under the host data directory.
 */
export function storeHome() {
  const raw = process.env.DSH_HOME
  if (typeof raw === 'string' && raw !== '') return raw
  return path.join(os.homedir(), '.dsh')
}

/**
 * Canonicalize a list of candidate host-home spellings, dropping unusable ones.
 * @param homes - candidate directories.
 * @returns canonical absolute paths, deduplicated.
 */
export function normalizeHomes(homes) {
  const out = new Set()
  for (const home of homes ?? []) {
    if (typeof home !== 'string' || home === '') continue
    let real = home
    try { real = fs.realpathSync.native(home) } catch { /* keep the spelling */ }
    out.add(process.platform === 'win32' ? real.toLowerCase() : real)
  }
  return [...out]
}

/**
 * Whether a canonical path falls inside the host data directory.
 * Rejects any path with a `.dsh` segment as well, so a custom location that
 * the host never reveals cannot be granted by accident.
 * @param p - canonical absolute path.
 * @param homes - canonical host-home candidates from {@link normalizeHomes}.
 * @returns true when the path is a host-home candidate or below one.
 */
export function isHostDataPath(p, homes) {
  const canonical = process.platform === 'win32' ? p.toLowerCase() : p
  const segments = canonical.split(/[\\/]+/)
  if (segments.includes('.dsh')) return true
  for (const home of homes ?? []) {
    if (canonical === home) return true
    const prefix = home.endsWith(path.sep) ? home : home + path.sep
    if (canonical.startsWith(prefix)) return true
  }
  return false
}

/**
 * The persisted index file.
 * @returns absolute path of the store.
 */
export function defaultStorePath() {
  return path.join(storeHome(), 'storages', 'folder_grant.json')
}

/** An empty store. */
function emptyStore() {
  return { version: STORE_VERSION, scopes: {} }
}

/**
 * The index key a session's grants live under.
 * In workspace mode every session of one working directory — including a
 * subagent that inherited that directory — resolves to the same key, so a grant
 * made once is restored for all of them.
 * @param session - the live session.
 * @param perWorkspace - whether grants are remembered per working directory.
 * @returns the store key.
 */
export function scopeKey(session, perWorkspace) {
  if (!perWorkspace) return `session:${session.id}`
  const cwd = session?.header?.cwd
  if (typeof cwd !== 'string' || cwd === '') return `session:${session.id}`
  let root = cwd
  try { root = fs.realpathSync.native(cwd) } catch { /* keep the recorded spelling */ }
  if (process.platform === 'win32') root = root.toLowerCase()
  return `workspace:${root}`
}

/**
 * Read the index; a missing, unreadable, or malformed file reads as empty.
 * A version 1 file (session-keyed) is discarded rather than migrated: its
 * grants named sessions that no longer own a scope here.
 * @param storePath - absolute path of the index.
 * @returns the parsed store.
 */
export function loadStore(storePath) {
  let text
  try { text = fs.readFileSync(storePath, 'utf8') } catch { return emptyStore() }
  let parsed
  try { parsed = JSON.parse(text) } catch { return emptyStore() }
  if (parsed === null || typeof parsed !== 'object' || parsed.version !== STORE_VERSION) {
    return emptyStore()
  }
  if (typeof parsed.scopes !== 'object' || parsed.scopes === null) return emptyStore()
  const scopes = {}
  for (const [key, entry] of Object.entries(parsed.scopes)) {
    if (entry === null || typeof entry !== 'object' || !Array.isArray(entry.roots)) continue
    const roots = entry.roots.filter(r => typeof r === 'string' && r !== '')
    if (roots.length > 0) scopes[key] = { roots, updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '' }
  }
  return { version: STORE_VERSION, scopes }
}

/**
 * Write the index atomically (sibling temp file + rename).
 * @param storePath - absolute path of the index.
 * @param store - the store to persist.
 */
export function saveStore(storePath, store) {
  const dir = path.dirname(storePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = `${storePath}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8')
  fs.renameSync(tmp, storePath)
}

/**
 * Whether a recorded path is still an existing directory at the same physical spelling.
 * @param p - the canonical path recorded when the grant was made.
 * @returns true when the grant can still be enforced.
 */
export function stillValid(p) {
  try {
    if (!fs.statSync(p).isDirectory()) return false
    return fs.realpathSync.native(p) === p
  } catch {
    return false
  }
}

/**
 * Check that the host actually carries the capabilities this plugin calls.
 * A host can match the version range and still lack a method, in which case
 * registering the tools would produce a plugin that looks installed and does
 * nothing.
 * @param ctx - the plugin context.
 * @returns a human-readable reason when a capability is missing, otherwise null.
 */
export function capabilityProblem(ctx) {
  if (typeof ctx?.sandboxPolicy?.registerWritableRoot !== 'function') {
    return 'the sandbox policy does not expose registerWritableRoot, so writable roots cannot be widened'
  }
  if (typeof ctx.sandboxPolicy.resolve !== 'function') {
    return 'the sandbox policy does not expose resolve, so a grant could not be read back'
  }
  if (typeof ctx?.approval?.request !== 'function') {
    return 'the approval seam is missing, so no grant could be approved'
  }
  if (typeof ctx?.tools?.register !== 'function') {
    return 'the tool registry is missing, so the grant tools cannot be registered'
  }
  return null
}

/**
 * Build the grant manager for one host context.
 * @param ctx - context providing sandboxPolicy and approval.
 * @param errors - the harness error constructors.
 * @param options - optional store path override.
 * @returns the tool definitions plus the lifecycle hooks.
 */
export function createManager(ctx, errors, options = {}) {
  const { ToolArgsError, ToolContextUnavailableError } = errors
  const storePath = options.storePath ?? defaultStorePath()
  const hostHomes = normalizeHomes(options.hostHomes)
  const perWorkspace = options.perWorkspace ?? true
  const maxRoots = Number.isSafeInteger(options.maxRoots) && options.maxRoots > 0
    ? options.maxRoots
    : MAX_ROOTS_PER_SESSION
  /** sessionId -> path -> { dispose, session } */
  const grants = new Map()

  function entriesOf(sessionId) {
    let entries = grants.get(sessionId)
    if (entries === undefined) {
      entries = new Map()
      grants.set(sessionId, entries)
    }
    return entries
  }

  function remember(session, p, dispose) {
    entriesOf(session.id).set(p, { dispose, session })
  }

  function drop(entries, p) {
    const entry = entries.get(p)
    if (entry === undefined) return false
    try { entry.dispose() } catch { /* already disposed */ }
    entries.delete(p)
    return true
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
    for (const [p, entry] of [...entries]) {
      const superseded = liveSession !== undefined && entry.session !== liveSession
      if (superseded || !stillValid(p)) {
        if (drop(entries, p)) revoked.push(p)
      }
    }
    if (entries.size === 0) grants.delete(sessionId)
    return revoked
  }

  /** Drop every tracked session's stale grants. */
  function pruneAll() {
    const revoked = []
    for (const sessionId of [...grants.keys()]) revoked.push(...pruneSession(sessionId))
    return revoked
  }

  /**
   * The extra roots currently in force for one session, as the policy sees them.
   * @param session - the live session.
   * @returns the resolved additional writable roots.
   */
  function policyRoots(session) {
    try {
      return [...(ctx.sandboxPolicy.resolve({ session }).additionalWritableRoots ?? [])]
    } catch {
      return []
    }
  }

  /**
   * Re-establish this session's persisted grants and prune dead ones.
   * Runs before each model step, so a resumed session regains its scope.
   * @param session - the live session.
   * @returns the paths re-registered by this call.
   */
  function hydrate(session) {
    pruneSession(session.id, session)

    const key = scopeKey(session, perWorkspace)
    const store = loadStore(storePath)
    const entry = store.scopes[key]
    if (entry === undefined) return []

    // Rewrite the record to drop paths that vanished while the host was down.
    const surviving = entry.roots.filter(stillValid)
    if (surviving.length !== entry.roots.length) {
      if (surviving.length === 0) delete store.scopes[key]
      else store.scopes[key] = { roots: surviving, updatedAt: new Date().toISOString() }
      saveStore(storePath, store)
    }

    const known = grants.get(session.id)
    const restored = []
    for (const p of surviving) {
      if (known !== undefined && known.has(p)) continue
      const dispose = ctx.sandboxPolicy.registerWritableRoot(session, p)
      remember(session, p, dispose)
      restored.push(p)
    }
    return restored
  }

  /**
   * Validate and canonicalize a requested directory.
   * @param raw - the model-supplied path.
   * @param session - the live session (for the workspace-root comparison).
   * @returns the canonical path.
   */
  function resolveTarget(raw, session) {
    const text = typeof raw === 'string' ? raw.trim() : ''
    if (text === '' || !path.isAbsolute(text)) {
      throw new ToolArgsError(['path must be a non-empty absolute directory path'])
    }
    let real
    try {
      real = fs.realpathSync.native(text)
    } catch {
      throw new ToolArgsError([`directory does not exist: ${text}`])
    }
    if (fs.lstatSync(text).isSymbolicLink()) {
      throw new ToolArgsError(['symlinked paths are rejected; pass the real directory instead'])
    }
    if (!fs.statSync(real).isDirectory()) {
      throw new ToolArgsError([`not a directory: ${text}`])
    }
    if (isHostDataPath(real, hostHomes)) {
      throw new ToolArgsError(['the DSH data directory holds credentials, session logs, and the profile, and is never grantable'])
    }
    const cwd = session?.header?.cwd
    if (typeof cwd === 'string' && cwd !== '') {
      let canonicalCwd = cwd
      try { canonicalCwd = fs.realpathSync.native(cwd) } catch { /* keep the recorded spelling */ }
      if (real === canonicalCwd) {
        throw new ToolArgsError(['that directory is already the session workspace; it is writable without a grant'])
      }
    }
    return real
  }

  const grantTool = {
    name: 'grant_write_dir',
    description:
      'Grant the current session write access to one additional directory outside its workspace. '
      + 'Requires explicit human approval. Affects only this session and only its file tools '
      + '(read, write, edit, glob, grep); sandboxed shell commands keep their original boundary. '
      + 'The grant is remembered and restored for later sessions in the same working directory. '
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
            description: 'Approval outcome: allowed-once, rejected, cancelled, unavailable, or already-granted.',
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
      const session = agent.session

      const real = resolveTarget(args.path, session)
      const revoked = pruneSession(session.id, session)
      const known = grants.get(session.id)
      const current = policyRoots(session)

      if (known !== undefined && known.has(real)) {
        return {
          outcome: 'already-granted',
          granted: current,
          revoked,
          note: `${real} is already granted for this session.`,
        }
      }
      if (current.length >= maxRoots) {
        throw new ToolArgsError([
          `this session already holds ${current.length} grants, the limit is ${maxRoots}; revoke one first`,
        ])
      }

      const outcome = await ctx.approval.request({
        agent,
        toolName: 'grant_write_dir',
        reason: typeof args.reason === 'string' && args.reason !== ''
          ? args.reason
          : `Allow this session to write files under ${real}`,
        displayReason: {
          en: typeof args.reason === 'string' && args.reason !== ''
            ? args.reason
            : `Allow this session to write files under ${real}`,
          zh: typeof args.reason === 'string' && args.reason !== ''
            ? args.reason
            : `允许本会话写入该目录：${real}`,
        },
        signal: exec.signal,
      })

      if (outcome !== 'allowed-once') {
        return { outcome, granted: policyRoots(session), revoked, note: 'Nothing was granted, so the session still cannot write there.' }
      }

      applyGrant(session, real)

      return {
        outcome,
        granted: policyRoots(session),
        revoked,
        note: 'Grant is runtime-only for this session and its sandboxed file tools; '
          + 'on Windows sandboxed shell commands do not inherit it. '
          + (perWorkspace
            ? 'It is restored automatically for later sessions in this working directory.'
            : 'It is restored automatically when this session is resumed.')
          + ' If the directory disappears, the grant is revoked before the next step.',
      }
    },
  }

  const revokeTool = {
    name: 'revoke_write_dir',
    description:
      'Withdraw one directory previously granted by grant_write_dir in this working scope, or every such grant. '
      + 'The withdrawal is also removed from the remembered grants, so it stays revoked for later sessions. '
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
      const session = agent.session
      const entries = grants.get(session.id)

      let targets
      if (typeof args.path === 'string' && args.path !== '') {
        const real = fs.existsSync(args.path) ? fs.realpathSync.native(args.path) : path.resolve(args.path)
        targets = [real]
      } else {
        targets = entries === undefined ? [] : [...entries.keys()]
      }

      const revoked = []
      for (const p of targets) {
        if (entries !== undefined && drop(entries, p)) revoked.push(p)
      }
      if (entries !== undefined && entries.size === 0) grants.delete(session.id)

      if (revoked.length === 0 && typeof args.path === 'string' && args.path !== '') {
        throw new ToolArgsError([`no grant recorded for this session at ${args.path}`])
      }

      const store = loadStore(storePath)
      const key = scopeKey(session, perWorkspace)
      const entry = store.scopes[key]
      if (entry !== undefined) {
        const remaining = entry.roots.filter(p => !revoked.includes(p))
        if (remaining.length === 0) delete store.scopes[key]
        else store.scopes[key] = { roots: remaining, updatedAt: new Date().toISOString() }
        saveStore(storePath, store)
      }

      return { revoked, granted: policyRoots(session) }
    },
  }

  /**
   * Every remembered scope, for the sidebar page.
   * @returns the stored scopes with their roots and scope key.
   */
  function listScopes() {
    const store = loadStore(storePath)
    return {
      perWorkspace,
      maxRoots,
      scopes: Object.entries(store.scopes).map(([key, entry]) => ({
        key,
        cwd: key.startsWith('workspace:') ? key.slice('workspace:'.length) : null,
        roots: [...entry.roots],
        updatedAt: entry.updatedAt,
      })),
    }
  }

  /**
   * Withdraw one remembered root, or every root of one scope, from the store
   * and from every live registration that belongs to that scope.
   * @param scope - the scope key reported by listScopes.
   * @param root - the canonical root to withdraw, or null for the whole scope.
   * @returns the paths that were withdrawn.
   */
  function revokeScope(scope, root) {
    const withdrawn = new Set()
    const store = loadStore(storePath)
    const entry = store.scopes[scope]
    if (entry !== undefined) {
      const targets = root === null || root === undefined ? entry.roots : entry.roots.filter(p => p === root)
      for (const p of targets) withdrawn.add(p)
      const remaining = entry.roots.filter(p => !targets.includes(p))
      if (remaining.length === 0) delete store.scopes[scope]
      else store.scopes[scope] = { roots: remaining, updatedAt: new Date().toISOString() }
      saveStore(storePath, store)
    }
    for (const [sessionId, entries] of [...grants]) {
      for (const [p, live] of [...entries]) {
        if (scopeKey(live.session, perWorkspace) !== scope) continue
        if (root !== null && root !== undefined && p !== root) continue
        if (drop(entries, p)) withdrawn.add(p)
      }
      if (entries.size === 0) grants.delete(sessionId)
    }
    return [...withdrawn]
  }

  /**
   * Register one validated root for a session and remember it under the
   * session's scope. Both the tool and the sidebar page end here.
   * @param session - the live session receiving the grant.
   * @param real - the canonical directory to grant.
   */
  function applyGrant(session, real) {
    const dispose = ctx.sandboxPolicy.registerWritableRoot(session, real)
    remember(session, real, dispose)

    const store = loadStore(storePath)
    const key = scopeKey(session, perWorkspace)
    const entry = store.scopes[key] ?? { roots: [], updatedAt: '' }
    if (!entry.roots.includes(real)) entry.roots.push(real)
    store.scopes[key] = { roots: entry.roots, updatedAt: new Date().toISOString() }
    saveStore(storePath, store)
  }

  /**
   * Grant a directory to one open conversation, on the user's own request.
   * Unlike the tool path this asks no approval: the caller is the person
   * clicking in the page, not the agent.
   * @param sessionId - the live session id.
   * @param rawPath - the absolute directory the user typed.
   * @returns the outcome and the roots now in force for that session.
   */
  function grantToSession(sessionId, rawPath) {
    let agent
    try { agent = ctx.get?.('agents')?.get?.(sessionId) } catch { agent = undefined }
    if (agent === undefined) {
      throw new ToolArgsError(['that conversation is not open in this Host; open it first, then grant'])
    }
    const session = agent.session
    const real = resolveTarget(rawPath, session)
    const revoked = pruneSession(session.id, session)
    const known = grants.get(session.id)
    const current = policyRoots(session)

    if (known !== undefined && known.has(real)) {
      return { outcome: 'already-granted', granted: current, revoked }
    }
    if (current.length >= maxRoots) {
      throw new ToolArgsError([
        `this session already holds ${current.length} grants, the limit is ${maxRoots}; revoke one first`,
      ])
    }
    applyGrant(session, real)
    return { outcome: 'granted', granted: policyRoots(session), revoked }
  }

  /**
   * The ids of sessions that currently own a live Agent, so the page can offer
   * only conversations it can grant to.
   * @returns live session ids.
   */
  function liveSessions() {
    try {
      return (ctx.get?.('agents')?.list?.() ?? []).map(agent => agent.session.id)
    } catch {
      return []
    }
  }

  return {
    definitions: [grantTool, revokeTool],
    hydrate, pruneAll, storePath, maxRoots,
    listScopes, revokeScope, grantToSession, liveSessions,
  }
}
