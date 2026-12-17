import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  MAX_ROOTS_PER_SESSION,
  capabilityProblem,
  createManager,
  isHostDataPath,
  loadStore,
  normalizeHomes,
  saveStore,
  scopeKey,
  stillValid,
} from '../tools.js'

class ToolArgsError extends Error {
  constructor(messages) {
    super(Array.isArray(messages) ? messages.join('; ') : String(messages))
    this.name = 'ToolArgsError'
  }
}

class ToolContextUnavailableError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ToolContextUnavailableError'
  }
}

const errors = { ToolArgsError, ToolContextUnavailableError }

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-test-'))
  const policy = new Map()
  const tools = []
  const live = new Map()
  const ctx = {
    get(name) { return this[name] },
    tools: { register(definition) { tools.push(definition); return () => { const i = tools.indexOf(definition); if (i >= 0) tools.splice(i, 1) } } },
    agents: {
      get(id) { return live.get(id) },
      list() { return [...live.values()] },
    },
    approval: {
      outcome: 'allowed-once',
      requests: [],
      async request(request) { this.requests.push(request); return this.outcome },
    },
    sandboxPolicy: {
      registerWritableRoot(session, dir) {
        const set = policy.get(session.id) ?? new Set()
        policy.set(session.id, set)
        set.add(dir)
        return () => set.delete(dir)
      },
      resolve({ session }) {
        const set = policy.get(session.id)
        return {
          mode: 'workspace-write',
          workspaceRoot: session.header.cwd,
          ...(set === undefined || set.size === 0 ? {} : { additionalWritableRoots: [...set] }),
        }
      },
    },
  }
  return { root, ctx, policy, tools, live, storePath: path.join(root, 'index.json') }
}

function mkdir(sb, name) {
  const p = path.join(sb.root, name)
  fs.mkdirSync(p, { recursive: true })
  return fs.realpathSync.native(p)
}

function session(sb, id = 'session-1') {
  return { id, header: { cwd: fs.realpathSync.native(sb.root) } }
}

function keyOf(sb, s = session(sb), perWorkspace = true) {
  return scopeKey(s, perWorkspace)
}

const exec = (s) => ({ agent: { session: s }, signal: new AbortController().signal })

test('grant writes the path into the policy and the index', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)
  const target = mkdir(sb, 'vault')

  const result = await m.definitions[0].execute({ path: target, reason: 'test' }, exec(s))

  assert.equal(result.outcome, 'allowed-once')
  assert.deepEqual(result.granted, [target])
  assert.deepEqual(loadStore(sb.storePath).scopes[keyOf(sb, s)].roots, [target])
})

test('the approval request carries a bilingual display reason', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const target = mkdir(sb, 'vault')

  await m.definitions[0].execute({ path: target }, exec(session(sb)))

  const request = sb.ctx.approval.requests[0]
  assert.equal(typeof request.displayReason.en, 'string')
  assert.match(request.displayReason.zh, /允许本会话写入该目录/)
  assert.ok(request.displayReason.zh.includes(target), 'the zh reason names the directory')
  assert.ok(request.displayReason.en.includes(target), 'the en reason names the directory')
})

test('capabilityProblem names the missing host method', () => {
  const complete = {
    sandboxPolicy: { registerWritableRoot() {}, resolve() {} },
    approval: { request() {} },
    tools: { register() {} },
  }
  assert.equal(capabilityProblem(complete), null)
  assert.match(capabilityProblem({ ...complete, sandboxPolicy: { resolve() {} } }), /registerWritableRoot/)
  assert.match(capabilityProblem({ ...complete, sandboxPolicy: { registerWritableRoot() {} } }), /resolve/)
  assert.match(capabilityProblem({ ...complete, approval: {} }), /approval seam/)
  assert.match(capabilityProblem({ ...complete, tools: {} }), /tool registry/)
  assert.match(capabilityProblem(undefined), /registerWritableRoot/)
})

test('a rejected approval grants nothing and persists nothing', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  sb.ctx.approval.outcome = 'rejected'
  const target = mkdir(sb, 'vault')
  const s = session(sb)

  const result = await m.definitions[0].execute({ path: target }, exec(s))

  assert.equal(result.outcome, 'rejected')
  assert.deepEqual(result.granted, [])
  assert.equal(loadStore(sb.storePath).scopes[keyOf(sb, s)], undefined)
})

test('hydrate restores a grant into a fresh host', async () => {
  const sb = sandbox()
  const target = mkdir(sb, 'vault')
  const first = createManager(sb.ctx, errors, { storePath: sb.storePath })
  await first.definitions[0].execute({ path: target }, exec(session(sb)))

  // Simulate a restart: new host context, empty in-memory policy, same index.
  const again = sandbox()
  const s = session(sb)
  const restored = createManager(again.ctx, errors, { storePath: sb.storePath }).hydrate(s)

  assert.deepEqual(restored, [target])
  assert.deepEqual([...again.policy.get('session-1')], [target])
})

test('a sibling session in the same working directory inherits the grant', async () => {
  const sb = sandbox()
  const target = mkdir(sb, 'vault')
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  await m.definitions[0].execute({ path: target }, exec(session(sb, 'session-parent')))

  const child = session(sb, 'session-child')
  const restored = m.hydrate(child)

  assert.deepEqual(restored, [target])
  assert.deepEqual([...sb.policy.get('session-child')], [target])
})

test('perWorkspace: false keeps grants bound to one session id', async () => {
  const sb = sandbox()
  const target = mkdir(sb, 'vault')
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath, perWorkspace: false })
  await m.definitions[0].execute({ path: target }, exec(session(sb, 'session-parent')))

  assert.deepEqual(m.hydrate(session(sb, 'session-child')), [], 'another session must not inherit')
  assert.deepEqual(m.hydrate(session(sb, 'session-parent')), [target], 'the same session id restores')
})

test('hydrate is idempotent across steps', async () => {
  const sb = sandbox()
  const target = mkdir(sb, 'vault')
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)
  await m.definitions[0].execute({ path: target }, exec(s))

  assert.deepEqual(m.hydrate(s), [])
  assert.deepEqual(m.hydrate(s), [])
  assert.deepEqual([...sb.policy.get('session-1')], [target])
})

test('hydrate drops a directory that vanished while the host was down', async () => {
  const sb = sandbox()
  const target = mkdir(sb, 'vault')
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)
  await m.definitions[0].execute({ path: target }, exec(s))

  fs.rmSync(target, { recursive: true, force: true })
  const restored = m.hydrate(s)

  assert.deepEqual(restored, [])
  assert.equal(loadStore(sb.storePath).scopes[keyOf(sb, s)], undefined)
  assert.equal(sb.policy.get('session-1')?.size ?? 0, 0)
})

test('revoke removes the grant and the remembered entry', async () => {
  const sb = sandbox()
  const target = mkdir(sb, 'vault')
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)
  await m.definitions[0].execute({ path: target }, exec(s))

  const result = m.definitions[1].execute({ path: target }, exec(s))

  assert.deepEqual(result.revoked, [target])
  assert.deepEqual(result.granted, [])
  assert.equal(loadStore(sb.storePath).scopes[keyOf(sb, s)], undefined)
  assert.deepEqual(m.hydrate(s), [], 'a revoked path must not come back')
})

test('revoke without a path clears every grant of the scope', async () => {
  const sb = sandbox()
  const a = mkdir(sb, 'a')
  const b = mkdir(sb, 'b')
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)
  await m.definitions[0].execute({ path: a }, exec(s))
  await m.definitions[0].execute({ path: b }, exec(s))

  const result = m.definitions[1].execute({}, exec(s))

  assert.deepEqual(result.revoked.sort(), [a, b].sort())
  assert.deepEqual(result.granted, [])
})

test('the DSH data directory is never grantable', async () => {
  const sb = sandbox()
  const home = mkdir(sb, 'dshhome')
  const homes = normalizeHomes([home])

  assert.equal(isHostDataPath(home, homes), true)
  assert.equal(isHostDataPath(path.join(home, 'storages'), homes), true)
  assert.equal(isHostDataPath(path.join(sb.root, 'vault'), homes), false)
  assert.equal(isHostDataPath(path.join(sb.root, 'dshhome-other'), homes), false, 'a sibling prefix must not match')

  const m = createManager(sb.ctx, errors, { storePath: sb.storePath, hostHomes: [home] })
  await assert.rejects(
    m.definitions[0].execute({ path: home }, exec(session(sb))),
    /DSH data directory/,
  )
  assert.equal(sb.ctx.approval.requests.length, 0, 'a refused target must not reach approval')
})

test('the guard holds even when no host-home candidate is supplied', () => {
  const sb = sandbox()
  const dotted = path.join(sb.root, '.dsh', 'nested')
  fs.mkdirSync(dotted, { recursive: true })

  assert.equal(isHostDataPath(dotted, []), true, 'a .dsh segment is refused without candidates')
  assert.equal(isHostDataPath(path.join(sb.root, 'plain'), []), false)
})

test('the session workspace itself is refused', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  await assert.rejects(
    m.definitions[0].execute({ path: sb.root }, exec(session(sb))),
    /already the session workspace/,
  )
})

test('invalid paths are rejected before approval', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)

  await assert.rejects(m.definitions[0].execute({ path: 'relative' }, exec(s)), /absolute/)
  await assert.rejects(m.definitions[0].execute({ path: path.join(sb.root, 'nope') }, exec(s)), /does not exist/)
  fs.writeFileSync(path.join(sb.root, 'file.txt'), 'x')
  await assert.rejects(m.definitions[0].execute({ path: path.join(sb.root, 'file.txt') }, exec(s)), /not a directory/)
  assert.equal(sb.ctx.approval.requests.length, 0, 'no approval should have been requested')
})

test('a repeated grant is idempotent and asks no second approval', async () => {
  const sb = sandbox()
  const target = mkdir(sb, 'vault')
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)

  await m.definitions[0].execute({ path: target }, exec(s))
  const again = await m.definitions[0].execute({ path: target }, exec(s))

  assert.equal(again.outcome, 'already-granted')
  assert.equal(sb.ctx.approval.requests.length, 1)
})

test('the per-session limit is enforced', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)

  for (let i = 0; i < MAX_ROOTS_PER_SESSION; i++) {
    await m.definitions[0].execute({ path: mkdir(sb, `dir-${i}`) }, exec(s))
  }
  await assert.rejects(m.definitions[0].execute({ path: mkdir(sb, 'overflow') }, exec(s)), /limit is 16/)
})

test('the limit is configurable and falls back to the default when invalid', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath, maxRoots: 2 })
  const s = session(sb)

  await m.definitions[0].execute({ path: mkdir(sb, 'a') }, exec(s))
  await m.definitions[0].execute({ path: mkdir(sb, 'b') }, exec(s))
  await assert.rejects(m.definitions[0].execute({ path: mkdir(sb, 'c') }, exec(s)), /limit is 2/)

  assert.equal(m.maxRoots, 2)
  assert.equal(createManager(sb.ctx, errors, { storePath: sb.storePath }).maxRoots, MAX_ROOTS_PER_SESSION)
  for (const invalid of [0, -1, 1.5, '8', null, undefined]) {
    assert.equal(
      createManager(sb.ctx, errors, { storePath: sb.storePath, maxRoots: invalid }).maxRoots,
      MAX_ROOTS_PER_SESSION,
      `maxRoots=${String(invalid)} must fall back`,
    )
  }
})

test('a corrupt index reads as empty instead of throwing', () => {
  const sb = sandbox()
  fs.mkdirSync(path.dirname(sb.storePath), { recursive: true })
  fs.writeFileSync(sb.storePath, '{ not json', 'utf8')
  assert.deepEqual(loadStore(sb.storePath), { version: 2, scopes: {} })
})

test('a version 1 index is discarded instead of migrated', () => {
  const sb = sandbox()
  fs.mkdirSync(path.dirname(sb.storePath), { recursive: true })
  fs.writeFileSync(sb.storePath, JSON.stringify({ version: 1, sessions: { 'session-9': { roots: ['C:\\x'] } } }), 'utf8')
  assert.deepEqual(loadStore(sb.storePath), { version: 2, scopes: {} })
})

test('saveStore creates the directory and round-trips', () => {
  const sb = sandbox()
  const store = { version: 2, scopes: { 'workspace:c:\\x': { roots: ['C:\\x'], updatedAt: 'now' } } }
  const file = path.join(sb.root, 'nested', 'index.json')
  saveStore(file, store)
  assert.deepEqual(loadStore(file).scopes['workspace:c:\\x'].roots, ['C:\\x'])
})

test('stillValid rejects a directory that was deleted', () => {
  const sb = sandbox()
  const target = mkdir(sb, 'vault')
  assert.equal(stillValid(target), true)
  fs.rmSync(target, { recursive: true, force: true })
  assert.equal(stillValid(target), false)
})

test('listScopes reports the remembered roots by scope', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)
  const vault = mkdir(sb, 'vault')

  await m.definitions[0].execute({ path: vault }, exec(s))

  const state = m.listScopes()
  assert.equal(state.perWorkspace, true)
  assert.equal(state.scopes.length, 1)
  assert.equal(state.scopes[0].key, keyOf(sb, s))
  assert.equal(state.scopes[0].cwd, keyOf(sb, s).slice('workspace:'.length))
  assert.deepEqual(state.scopes[0].roots, [vault])
})

test('revokeScope withdraws one root from the index and the live policy', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)
  const a = mkdir(sb, 'a')
  const b = mkdir(sb, 'b')
  await m.definitions[0].execute({ path: a }, exec(s))
  await m.definitions[0].execute({ path: b }, exec(s))

  const revoked = m.revokeScope(keyOf(sb, s), a)

  assert.deepEqual(revoked, [a])
  assert.deepEqual([...sb.policy.get('session-1')], [b])
  assert.deepEqual(loadStore(sb.storePath).scopes[keyOf(sb, s)].roots, [b])
})

test('revokeScope without a root withdraws the whole scope', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb)
  const a = mkdir(sb, 'a')
  const b = mkdir(sb, 'b')
  await m.definitions[0].execute({ path: a }, exec(s))
  await m.definitions[0].execute({ path: b }, exec(s))

  const revoked = m.revokeScope(keyOf(sb, s), null)

  assert.deepEqual(revoked, [a, b])
  assert.equal(loadStore(sb.storePath).scopes[keyOf(sb, s)], undefined)
  assert.equal(sb.policy.get('session-1').size, 0)
})

test('revokeScope reaches every session that shares the scope', async () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const parent = session(sb, 'session-parent')
  const vault = mkdir(sb, 'vault')
  await m.definitions[0].execute({ path: vault }, exec(parent))
  const child = session(sb, 'session-child')
  m.hydrate(child)

  m.revokeScope(keyOf(sb, parent), vault)

  assert.equal(sb.policy.get('session-parent').size, 0)
  assert.equal(sb.policy.get('session-child').size, 0)
})

test('grantToSession grants for an open conversation and remembers the scope', () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const s = session(sb, 'session-ui')
  sb.live.set('session-ui', { session: s })
  const vault = mkdir(sb, 'vault')

  const result = m.grantToSession('session-ui', vault)

  assert.equal(result.outcome, 'granted')
  assert.deepEqual(result.granted, [vault])
  assert.deepEqual([...sb.policy.get('session-ui')], [vault])
  assert.deepEqual(loadStore(sb.storePath).scopes[keyOf(sb, s)].roots, [vault])
  assert.equal(m.grantToSession('session-ui', vault).outcome, 'already-granted')
})

test('grantToSession refuses a conversation that is not open', () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  const vault = mkdir(sb, 'vault')
  assert.throws(() => m.grantToSession('session-closed', vault), /not open/)
})

test('liveSessions lists the open conversations', () => {
  const sb = sandbox()
  const m = createManager(sb.ctx, errors, { storePath: sb.storePath })
  sb.live.set('a', { session: session(sb, 'a') })
  sb.live.set('b', { session: session(sb, 'b') })
  assert.deepEqual(m.liveSessions(), ['a', 'b'])
})
