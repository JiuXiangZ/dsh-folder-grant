# dsh-lightweight-roots

Approval-gated extra writable directories for one DeepSeek Harness session,
persisted across resumes.

It widens the sandbox allow-list through the harness's own per-session grant
API. It does not replace `ctx.fs` or `ctx.sandbox`, fork any client UI, or change
the session working directory.

## Install

```powershell
# from a packed tarball
dsh plugin --profile desktop add "file:E:/path/to/dsh-lightweight-roots-0.4.0.tgz"
```

Or through the plugin manager's `install_bundle` with a `file:` spec.

The profile records the tarball path, so keep that file where the install left
it pointing. Every released tarball is archived under `_releases/<version>/`.

## Use

Just ask in a session:

> 把 D:\Obsidian\Vault 也加进来

The agent calls `grant_write_dir`, an approval prompt appears, and after you
approve the session can write there with its file tools. Grants can be stacked
up to 16 per session.

To withdraw:

> 把刚才那个目录的写权限去掉

`revoke_write_dir` with no path clears every grant of the session.

## What it buys and what it does not

| Capability | Covered |
|---|---|
| `write` / `edit` / `read` in the extra directory | yes |
| `glob` / `grep` | only with an explicit absolute path |
| Sandboxed shell commands (`pwsh`) on Windows | no |
| `@` file-reference completion | no |
| Files sidebar tree | no |
| Changed-files card / diff | no |
| LSP, skill discovery | no |

The lower half of that table needs the consumers of a workspace root to learn
about extra roots. This plugin deliberately does not do that: it stays additive
so it cannot collide with a plugin that replaces the sandbox providers.

## Design

```
index.js    host wiring: ctx.tools / ctx.on / ctx.effect
tools.js    pure logic: path policy, grant registry, persisted index
test/       node:test suite, no harness needed
```

`tools.js` imports only Node built-ins, so the suite runs outside the host:

```powershell
node test/tools.test.mjs
```

`node --test` also works, except inside a confined shell that refuses the
runner's subprocess pipes; running the file directly avoids that.

## Release

```powershell
$env:DSH_PNPM='C:\...\pnpm\bin\pnpm.mjs'
node scripts/release.mjs
```

Packs the package into `_releases/<version>/` and refuses to overwrite an
existing version directory. Bump `version` in `package.json` and add a
`CHANGELOG.md` section first.

## Safety

- The DSH data directory (`$DSH_HOME`, holding credentials, session logs, and
  the profile) is never grantable.
- The session workspace itself is refused as redundant.
- Relative paths, missing paths, non-directories, and symlinks are rejected
  before approval is requested.
- A grant whose directory disappears is dropped before the next model step, so
  it cannot break write enforcement for the session.
