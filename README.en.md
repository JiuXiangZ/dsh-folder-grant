# dsh-folder-grant

[中文](README.md) | English

An extremely small plugin for DeepSeek Harness.

DeepSeek Harness lets you pick exactly one folder as the workspace. Why shouldn't the sandbox be able to cover a few parallel folders instead?

The plugin grants a session extra writable folders outside its main working directory. Once you add one under a workspace, later sessions in that workspace — and the subagents they spawn — can use those folders too.

To keep the plugin simple, portable across versions, and compatible with other plugins, it does nothing more than append entries to the sandbox's write allow-list. It replaces no provider and never changes the session's working directory.

What we care about most is broad applicability and non-interference. A UI entry point can wait for a stable DSH release, and the no-UI version will keep shipping alongside it. The goal is a plugin small and single-purpose enough to drop into another tool system's unified UI.

If a pinned version range does not bother you and you want more features, look at `dsh-plugin-multi-root-workspace` and similar work. If you want a UI and something lightweight, look at `dsh-extra-folders`.

## How it works

DSH derives every write decision from one policy per call:

```ts
{ mode: 'workspace-write', workspaceRoot, additionalWritableRoots?, sessionId? }
```

The plugin appends to `additionalWritableRoots`, once someone approves:

```js
const outcome = await ctx.approval.request({
  agent, toolName: 'grant_write_dir',
  reason: `Allow this session to write under ${dir}`,
  displayReason: { en, zh },   // the approval UI picks the active language
  signal,
})
if (outcome !== 'allowed-once') return { granted: [] }

ctx.sandboxPolicy.registerWritableRoot(agent.session, dir)
const after = ctx.sandboxPolicy.resolve({ session: agent.session }) // read back
```

A grant is one map entry inside the host process. No files are copied, nothing is mounted, no root is swapped.

## Constraints

The plugin is meant to join other compositions, so its constraints matter more than its feature list.

- **No client half.** No `dsh.client`, no React, no slots, no styles, no build step. A tool registry, the sandbox policy, and the approval seam are enough: the desktop app, `dsh web`, a headless run, an SDK host.
- **No runtime dependencies.** `tools.js` uses only `node:fs`, `node:os`, `node:path`; `index.js` adds `@deepseek-ai/dsh-tools` for `defineTool`.
- **Additive.** It calls `ctx.sandboxPolicy.registerWritableRoot` instead of replacing `ctx.fs` or `ctx.sandbox`, so it does not collide with plugins that replace those providers.
- **Four touch points.** `ctx.tools.register`, `ctx.approval.request`, the sandbox-policy service, and one `agent/pre-step` listener.
- **Nothing left in the profile.** State is a JSON file under `$DSH_HOME/storages`, keyed by working directory and written atomically. Removing the plugin is the same as never having installed it.
- **Brakes.** When the host lacks a method the plugin calls, activation logs it and returns without registering anything, instead of leaving behind a plugin that looks installed and does nothing.

## Install

Download the latest `dsh-folder-grant-<version>.tgz` from
[Releases](https://github.com/JiuXiangZ/dsh-folder-grant/releases), then:

```powershell
dsh plugin --profile desktop add "file:<download-dir>/dsh-folder-grant-<version>.tgz"
```

Or pack it yourself (`pnpm pack`) and install the same way.

`package.json` declares `engines.dsh`, so a host outside that range refuses the install. The range is `>=0.2.2-rc.2 <0.5.0-0`, and the floor is measured rather than assumed: `@deepseek-ai/dsh-sandbox-policy` only gains `registerWritableRoot` in `0.2.2-rc.2`, so on anything older the plugin would install and do nothing. `0.2.2-rc.5`, `0.3.0-rc.2`, `0.3.0-rc.4`, `0.3.0-rc.5` and `0.4.1-alpha.1` are the versions it was actually run on.

## Use

Say it in a session:

> add D:\Obsidian\Vault to the folders this session can write

The agent calls `grant_write_dir`, you approve once, and the working directory's file tools can write there. Each working directory holds 16 by default; `maxRoots` changes that.

To withdraw:

> drop write access to that folder

`revoke_write_dir` with no path clears every grant of the working directory.

## Sidebar entry

With the Web or Desktop UI, the left sidebar gains a **Writable folders** entry. It lists the remembered extra writable directories grouped by workspace, each with a revoke button. At the bottom, pick an open conversation, type an absolute path, and the directory is added for it; that click is yours, so no approval prompt appears. Asking the agent to call `grant_write_dir` in a session still needs approval.

The entry needs host 0.3.0-rc.2 or newer. On older hosts only the tools exist, and the capability is unchanged.

DSH 0.3's Chat preset offers only the web search and fetch tools, so in Chat mode the agent cannot call `grant_write_dir`; the sidebar page still works. Use Standard when you want to grant from a conversation.

## What it covers, and what it does not

This table is the boundary. Only the first two rows come from being on the writable list; everything below stays anchored to the session's working directory.

| Capability | In an extra folder | Why |
|---|---|---|
| `write` / `edit` | yes, after approval | the grant widens the write policy |
| `read` | yes, always | reads are not restricted by the file sandbox |
| `glob` / `grep` | yes, with an absolute path | the search tools accept any absolute root |
| `AGENTS.md` discovery | no | instruction files are found upward from the working directory |
| Skill discovery | no | only four fixed locations are scanned |
| `@` file completion | no | the candidate index is built per agent around the working directory |
| Files sidebar tree | no | the tree scope is derived from the session identity on the wire |
| Changed-files card / diff | no | per-turn git snapshots are taken at the working directory |
| LSP | no | language servers mount per workspace, and are not installed by default |
| Shell writes (Windows) | no | process confinement ignores extra roots |

The lower half would require every consumer of the workspace root to learn about extra roots. The multi-root family does that by replacing the sandbox providers and forking the file tree, at the cost of size and long-term maintenance. This plugin takes the additive route, which is why the code stays small.

## Persistence and scope

Grants live in `$DSH_HOME/storages/folder_grant.json`, keyed by working directory:

```json
{
  "version": 2,
  "scopes": {
    "workspace:e:\\dshworking\\notes": { "roots": ["E:\\Obsidian\\Vault"] }
  }
}
```

The scope is re-registered before every model step. As a result:

- a new session in the same directory needs no second approval
- a subagent inherits it, because it starts in its parent's working directory
- restarting the host restores it from disk

To bind grants to a single session instead, set it on the plugin row:

```yaml
- id: folder-grant
  config:
    perWorkspace: false
```

A granted folder that disappears is dropped from the list. The sandbox builds its allow-list by stat-ing every extra root and throwing on the first unreadable one, so one stale entry would break `write` and `edit` for the whole session.

## Safety

- `$DSH_HOME` — credentials, session logs, the profile — is never grantable, and any path with a `.dsh` segment is refused outright
- The session's own working directory is refused as redundant
- Relative paths, missing paths, non-directories, and symlinks are rejected before approval is requested
- Approval is fail-closed: `rejected`, `cancelled`, and `unavailable` all count as no grant
- Failures during cleanup and restoration never reach the model step

## Code layout

```
index.js    host wiring: ctx.tools / ctx.on / ctx.effect, host-home candidates, two HTTP routes
client.js   browser half: sidebar entry, management page
tools.js    pure logic: path policy, grant registry, persisted index
test/       node:test suite, no host required
```

`tools.js` imports only Node built-ins, so the suite runs directly:

```powershell
node test/tools.test.mjs
```

`node --test` works too, except inside a confined shell — the test runner needs subprocess pipes, which get blocked. Running the file directly avoids that.

## Releasing

```powershell
$env:DSH_PNPM='C:\...\pnpm\bin\pnpm.mjs'
node scripts/release.mjs
```

It packs into `../_releases/<version>/` and refuses to overwrite an existing version directory. The flow is: bump `version`, add a `CHANGELOG.md` section, then run it.

## AI collaboration

This plugin was written through step-by-step human–AI collaboration.

| Role | What it did |
|---|---|
| Human | Set the positioning and boundaries, naming, feature trade-offs, per-version acceptance and release; reviewed the code as it was written alongside the AI |
| AI (DeepSeek Harness coding agent, deepseek-flash) | Wrote the code together with the human, step by step; wrote and ran the tests; drafted the documentation |

Documentation was drafted by the AI and corrected by the human. Tests were written and run by the AI.

Every claim here comes from something actually run: the unit tests, real grants and revocations on Windows desktop, and failure cases built on purpose. Anything not tested is called out — how the delivery card renders for an extra folder, for instance.

The code is released after human review. If something breaks in use, open an issue.

## License

MIT. See [LICENSE](LICENSE).
