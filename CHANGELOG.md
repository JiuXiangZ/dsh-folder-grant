# Changelog

Every published version, what changed, and why. Formats: `0.10.0` current;
`0.3.0` never shipped and has no entry — its planned work landed in `0.4.0`.

## 0.10.0 — 2026-12-29

Declares support for the DSH 0.4 line. Checked against 0.4.0-rc.2 sources and
run on 0.4.1-alpha.1.

- `engines.dsh` and the `@deepseek-ai/dsh-tools` peer now say
  `>=0.2.2-rc.2 <0.5.0-0`. The old `<0.4.0-0` upper bound would have refused
  0.4.0-rc.2 outright.
- Present with the same signatures in the 0.4.0-rc.2 packages:
  `registerWritableRoot`, `approval.request`, `agent/pre-step`,
  `tools.register`, `defineTool`, `ToolArgsError`,
  `ToolContextUnavailableError`, `webServer.register` (routes still default to
  required auth), `agents.get`/`list`, and the sessions snapshot fields the
  page reads (`ids`, `byId`, `displayTitle`, `cwd`, `origin`).
- The client side is intact too: `__ModuleLoader__`, the `slots` service with
  `inject`/`register`, and `locale.register`/`bind`.
- 0.4's upgrade guides rename the timer service, Cordis associated service
  keys, and the `ctx.on` prepend shorthand. This plugin uses none of them.
- Ran on 0.4.1-alpha.1: the bundle loaded, the sidebar entry and main page
  were active, `grant_write_dir` went through approval and the resolved policy
  listed the new root, and `revoke_write_dir` withdrew it.
- The three routes now state `auth: 'required'` explicitly, the same policy
  they already got by default. The market entry's note that they lack DSH
  route admission came from a scanner and does not match the code.

## 0.9.3 — 2026-12-18

Checked against DSH 0.3.0-rc.4; documentation only.

- No code change was needed. `registerWritableRoot`, `approval.request`,
  `agent/pre-step`, `tools.register`, `defineTool`, `webServer.register` and
  `agents.get` still exist with the same signatures, and the sessions snapshot
  the page reads (`ids`, `byId`, `displayTitle`, `cwd`, `origin`) is unchanged.
- Both the sidebar entry and the `main` panel registered and were active, and
  the two tools appeared in the agent's tool list.
- README records `0.3.0-rc.4` as a tested host, and notes that DSH 0.3's Chat
  preset exposes only web search and fetch: the agent tool is unavailable
  there, while the sidebar page still works.

## 0.9.2 — 2026-12-17

Page copy only; no behavior change.

- The add-section label on the sidebar page is now 「选取对话添加附加目录」 /
  "Select a conversation and add an extra directory".

## 0.9.1 — 2026-12-17

Page copy only; no behavior change.

- The sidebar page subtitle now says a workspace's extra writable directories
  can be added here or from a conversation, where the agent calls
  `grant_write_dir`, and that approved directories are listed on the page.

## 0.9.0 — 2026-12-17

Grant from the sidebar page by picking an open conversation; the agent tools
are unchanged.

- The page's add section is now a conversation picker plus an absolute path.
  It calls `POST /api/dsh-folder-grant/grant` with `{ sessionId, path }`. That
  click is the user's own action, so no approval prompt appears; the agent
  tool path still asks.
- `createManager()` gains `grantToSession(sessionId, path)` and
  `liveSessions()`. `grantToSession` resolves the open session through
  `ctx.agents.get` and then uses the same internal `applyGrant` the tool uses,
  so the page and the tool cannot drift apart.
- The `state` response now carries `live` (the ids of open sessions) so the
  page offers only conversations it can grant to.
- Tests: 29 cases, adding the page grant, the closed-conversation refusal, and
  the live list.

## 0.8.0 — 2026-12-17

A left-sidebar entry for the Web and Desktop UI. The Host tools are unchanged.

- `client.js` is the browser half: a `sidebar.panellist` entry with id
  `folder-grant` and its `main` page under the same key. The page lists the
  remembered scopes and roots, revokes a root (index entry plus every live
  registration in that scope), and starts a new session with a prefilled
  `grant_write_dir` request.
- Two exact routes on the web server carry the state:
  `POST /api/dsh-folder-grant/state` and `POST /api/dsh-folder-grant/revoke`.
  They keep the server's default required admission, so only an authenticated
  Peer reaches them. Without a web server the plugin registers no routes and
  stays host-only.
- `createManager()` now returns `listScopes()` and `revokeScope(scope, root)`;
  the revoke path disposes live registrations as well as the index entry.
- Tests: 26 cases, adding the scope listing and the three revoke shapes.
- The sidebar entry needs host 0.3.0-rc.2 or newer, where `main` and
  `sidebar.panellist` exist. On 0.2.x the tools still load.

## 0.7.0 — 2026-12-15

Supports DSH 0.3. No code change; the version gate was the only blocker.

- `engines.dsh` and the `@deepseek-ai/dsh-tools` peer now say
  `>=0.2.2-rc.2 <0.4.0-0`, so a 0.3.0 host accepts the plugin again. The old
  `<0.3.0-0` upper bound was correct when it was written and simply left the
  new line out.
- `engines.node` is `>=24.9.0`, the Node floor of every supported DSH
  release. 0.3.0 itself requires 24.22.3.
- Checked against the installed 0.3.0-rc.2 sources: `registerWritableRoot`,
  `resolve`, `approval.request`, `tools.register`, `defineTool`,
  `ToolArgsError`, `ToolContextUnavailableError`, `agent/pre-step` and the
  bundle patch dialect are unchanged.
- Live on 0.3.0-rc.2: the bundle loads, a grant goes through approval and
  `registerWritableRoot`, the resolved policy lists the new root, the index
  is written, and a revoke removes both the registration and the index entry.
- One 0.3 difference, left as is: a Host move can change a session's working
  directory through `workspace-root/change`, while the remembered scope is
  still keyed by the original project directory in the session header.
  Grants already made are unaffected.

## 0.6.3 — 2026-12-10

Version gate cut down to the range the code actually needs.

- `engines.dsh` and the `@deepseek-ai/dsh-tools` peer now declare
  `>=0.2.2-rc.2 <0.3.0-0`. The old `>=0.2.1-rc.1` floor was a guess that was
  never checked, and it was wrong: those hosts would install the plugin and
  every grant would fail.
- The floor was measured by unpacking all 51 published
  `@deepseek-ai/dsh-sandbox-policy` tarballs and searching them for
  `registerWritableRoot`. It first appears in `0.2.2-rc.2`; every release from
  `0.0.1-rc.1` up to `0.2.2-rc.1` lacks it.
- Both READMEs drop the promise to correct the range later, and 0.2.1
  compatibility leaves the untested list, because it is now a measured no.

## 0.6.2 — 2026-12-10

Packaging metadata and install instructions; no code change.

- `package.json` gains `repository`, `homepage`, and `bugs`, so the npm and
  GitHub pages link to each other.
- Both READMEs now point at the Releases page instead of a placeholder path, and
  use a `<version>` placeholder so the section does not need editing on every
  release.

## 0.6.1 — 2026-12-10

Documentation correction; no code change.

- The 0.6.0 entry said 21 tests. There are 22.
- That entry also described the README as opening with a Chinese summary followed
  by the contract. After the rewrite it opens with the positioning, and the
  contract sits under 「插件约束」 / "Constraints". The entry now says that.

## 0.6.0 — 2026-12-10

Robustness and wording, no behavior change for a supported host.

- **Activation capability probe.** A host can match the version range and still
  lack a method, in which case the tools would register and every grant would
  fail at call time. `capabilityProblem()` now checks
  `registerWritableRoot`, `resolve`, `approval.request`, and
  `tools.register`; when one is missing, activation logs the reason and
  registers nothing.
- **Bilingual approval prompt.** The request now carries `displayReason`
  (`en` and `zh`), which the approval UI resolves against the active
  language, so the prompt follows the interface language instead of always
  showing English.
- **Configurable cap.** `maxRoots` on the plugin row overrides the default of 16
  per working scope. Values that are not positive safe integers fall back to 16.
  The count includes roots configured elsewhere on the host.
- **Bilingual README.** `README.md` is Chinese and `README.en.md` mirrors it.
  Both open with the positioning and state the composition contract before the
  feature list.
- Tests: 22 cases, adding the capability probe, the bilingual reason, and the
  configurable cap.

## 0.5.1 — 2026-12-10

Renamed from `dsh-lightweight-roots` to `dsh-folder-grant`.

- The old name described the implementation (`roots`, `lightweight`) rather than
  what the plugin does. The new one matches the tools it registers
  (`grant_write_dir` / `revoke_write_dir`) and separates it from the existing
  `dsh-extra-folders`, which grants folders from a dialog instead of from a
  conversation.
- The cordis plugin name is now `folder-grant` and the loader row id is
  `folder-grant`.
- The index file moves to `$DSH_HOME/storages/folder_grant.json`. A store left
  by the old name is not migrated; it was empty when the rename happened.
- No behavior change.

## 0.5.0 — 2026-12-10

Grants follow the working directory instead of one session id.

- The index key is the session's canonical `header.cwd`. A grant made once is
  restored for every later session in that working directory, and for a
  subagent, which starts in its parent's directory. Approval is asked once per
  directory instead of once per conversation.
- New row config `perWorkspace` (default `true`). `false` restores the previous
  per-session binding.
- Index format is version 2 (`scopes`). A version 1 file is discarded rather
  than migrated, because its keys name sessions that no longer own a scope.
- Tests: 19 cases, adding sibling-session inheritance and the
  `perWorkspace: false` opt-out.

## 0.4.1 — 2026-12-10

Fixes the host-data guard, which was not guarding anything.

- `isHostDataPath` compared against `process.env.DSH_HOME` only. The harness
  injects that variable into shell children, not into the host process, so the
  candidate list was usually empty and the data directory was grantable.
  Verified against a live host: granting `~/.dsh` was accepted.
- The guard now takes candidate spellings from three places: `DSH_HOME` when
  present, the directory containing both `profiles/` and `storages/` located by
  walking up from the installed package, and `~/.dsh`. Candidates are
  realpath-canonicalized and compared case-insensitively on Windows.
- Any path with a `.dsh` segment is refused as well, so a custom host-home
  location the host never reveals still cannot be granted.
- Tests: the guard is exercised without touching `process.env`, plus a case for
  an empty candidate list.

## 0.4.0 — 2026-12-10

Persistence, packaging, and a test suite.

- Grants are recorded in `$DSH_HOME/storages/folder_grant.json` and
  re-registered before each model step. An `agent/pre-step` hook restores a
  resumed session's grants and drops entries whose directory no longer resolves.
- Revocation removes the persisted entry, so it stays revoked.
- `$DSH_HOME` and the session workspace itself are refused; 16 directories per
  scope; a repeated grant returns `already-granted` without a second approval.
- Split into `index.js` (host wiring) and `tools.js` (pure logic importing only
  Node built-ins), so the suite runs without a harness.
- Bundle metadata: `locale/en.json`, `locale/zh.json`, `icon.svg`,
  `docs/DETAIL.md`, `engines.dsh`.
- `scripts/release.mjs` packs into `_releases/<version>/` and refuses to
  overwrite.
- Tests: 15 cases plus schema validation against the real harness validators.

## 0.2.0 — 2026-12-10

Fixes a defect and a crash-class hazard.

- Tool registrations are created inside `ctx.effect()` and the effect returns
  their disposers, so unloading the plugin unregisters them.
- A granted directory that disappears used to stay in the session's extra-root
  list. The sandbox derives its allow-list by `realpath`/`stat` on every extra
  root and throws `SANDBOX_INVALID_ROOT` on the first unreadable one, which broke
  `write` and `edit` for the whole session. Stale grants are now withdrawn before
  each model step.
- Grants recorded for a superseded session object are dropped.
- New tool `revoke_write_dir`, single path or every grant of the scope.
- `grant_write_dir` reports `revoked` alongside `granted`.

## 0.1.0 — 2026-12-10

First working version.

- One approval-gated tool, `grant_write_dir`, calling
  `ctx.sandboxPolicy.registerWritableRoot()` after approval.
- Rejects relative paths, missing paths, non-directories, and symlinks before
  asking for approval.
- Reads the policy back through `resolve()` and reports the roots actually in
  force.
