# dsh-lightweight-roots

Approval-gated extra writable directories for a DeepSeek Harness working
directory, remembered across sessions.

A small plugin that widens a session's sandbox allow-list with directories
outside its workspace. It uses the harness's own per-session grant API, so it
does not replace `ctx.fs` or `ctx.sandbox`, does not fork any client UI, and
does not change the session working directory.

## How it works

Every DSH write decision is derived from one policy per call:

```ts
{ mode: 'workspace-write', workspaceRoot, additionalWritableRoots?, sessionId? }
```

The plugin appends to `additionalWritableRoots` for the calling session, after
asking the human:

```js
const outcome = await ctx.approval.request({ agent, toolName, reason, signal })
if (outcome !== 'allowed-once') return { granted: [] }

ctx.sandboxPolicy.registerWritableRoot(agent.session, dir)
const after = ctx.sandboxPolicy.resolve({ session: agent.session }) // read back
```

That is the whole mechanism. The grant is a `Map` entry in the host process;
nothing is copied, mounted, or re-rooted. Because it is additive, it cannot
collide with a plugin that replaces the sandbox providers.

## Install

```powershell
dsh plugin --profile desktop add "file:E:/path/to/dsh-lightweight-roots-0.5.0.tgz"
```

Or through the plugin manager with a `file:` spec. `package.json` declares
`engines.dsh`, so an unsupported host refuses the install instead of loading
half the plugin.

## Use

Ask in a session:

> add D:\Obsidian\Vault to this session's writable folders

The agent calls `grant_write_dir`, you approve once, and the session's file
tools can write there. Up to 16 directories per working directory.

To withdraw:

> drop write access to that folder

`revoke_write_dir` with no path clears every grant of the working directory.

## What it covers

This is where the plugin deliberately stops. Only the first two rows come from
being on the writable list; everything below them is anchored to the session's
working directory by other DSH subsystems.

| Capability | In an extra directory | Why |
|---|---|---|
| `write` / `edit` | yes, after approval | the grant widens the write policy |
| `read` | yes, always | reads are not restricted by the file sandbox |
| `glob` / `grep` | yes, with an absolute path | the search tools accept any absolute root |
| `AGENTS.md` discovery | no | instruction files are found from the working directory upward |
| Skill discovery | no | only four fixed roots are scanned |
| `@` file completion | no | the candidate index is built per agent around the working directory |
| Files sidebar tree | no | the tree scope is derived from the session identity on the wire |
| Changed-files card / diff | no | per-turn git snapshots are taken at the working directory |
| LSP | no | language servers are mounted per workspace (and are not installed by default) |
| Sandboxed shell writes (Windows) | no | process confinement ignores extra roots |

The lower half would require the consumers of a workspace root to learn about
extra roots. The `multi-root` family of plugins does that by replacing the
sandbox providers and forking the Files tree. This plugin stays additive
instead, which is why it is a few hundred lines rather than several megabytes.

## Persistence and scope

Grants are written to `$DSH_HOME/storages/lightweight_roots.json`, keyed by the
session's working directory:

```json
{
  "version": 2,
  "scopes": {
    "workspace:e:\\dshworking\\notes": { "roots": ["E:\\Obsidian\\Vault"] }
  }
}
```

Before every model step the plugin re-registers the scope. As a result:

- a new conversation in the same directory gets the grants without another
  approval;
- a subagent inherits them, because it starts in its parent's directory;
- restarting the host restores them from disk.

Set `perWorkspace: false` on the plugin row to bind grants to a single session
id instead:

```yaml
- id: lightweight-roots
  config:
    perWorkspace: false
```

A grant whose directory disappeared is dropped instead of restored. The sandbox
builds its allow-list by stat-ing every extra root and throwing on the first
unreadable one, so a stale entry would break `write` and `edit` for the whole
session.

## Safety

- `$DSH_HOME` (credentials, session logs, the profile) and everything below it is
  never grantable. A path with a `.dsh` segment is refused as well.
- The session workspace itself is refused as redundant.
- Relative paths, missing paths, non-directories, and symlinks are rejected
  before approval is requested.
- Approval is fail-closed: `rejected`, `cancelled`, and `unavailable` all grant
  nothing.
- Cleanup and restoration never throw into the model step.

## Design

```
index.js    host wiring: ctx.tools / ctx.on / ctx.effect, host-home candidates
tools.js    pure logic: path policy, grant registry, persisted index
test/       node:test suite, no harness needed
```

`tools.js` imports only Node built-ins, so the suite runs outside the host:

```powershell
node test/tools.test.mjs
```

`node --test` also works, except inside a confined shell that refuses the
runner's subprocess pipes; running the file directly avoids that.

## Releasing

```powershell
$env:DSH_PNPM='C:\...\pnpm\bin\pnpm.mjs'
node scripts/release.mjs
```

Packs into `../_releases/<version>/` and refuses to overwrite an existing
version directory. Bump `version`, add a `CHANGELOG.md` section, then release.

## 中文概要

一个给 DeepSeek Harness 用的小插件：给某个会话额外授权几个工作区外的可写目录。

- **怎么做的**：往沙箱策略的 `additionalWritableRoots` 里加一条，就这一步。不替换任何 provider，不改工作区，不改会话目录。
- **怎么用**：在会话里说「把某个目录加进来」，审批一次即可；撤销说一句。
- **记得住**：按工作区记，同一目录下的新会话、以及它派生的子 agent，都会自动继承；`.dsh` 目录永远不给。
- **边界**：只管写权限和读。`@` 补全、文件树、改动卡片、AGENTS.md、skills、LSP 都还是绑在工作区上，不在这个插件的范围内。

## License

MIT. See [LICENSE](LICENSE).
