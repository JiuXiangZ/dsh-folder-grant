# Lightweight write roots

Give one DSH session write access to directories outside its workspace, one
approval at a time, without replacing any sandbox provider.

## What it does

DSH derives every write decision from one policy per call:
`workspaceRoot` plus `additionalWritableRoots`. This plugin adds entries to the
second list for the calling session only, using the harness's own
`ctx.sandboxPolicy.registerWritableRoot(session, directory)` and asking
`ctx.approval` first.

It does not replace `ctx.fs` or `ctx.sandbox`, does not fork any client UI, and
does not change the session working directory.

## Tools

`grant_write_dir({ path, reason? })`

Validates the path, asks for approval, registers the grant, and records it in
the session's index. A rejected or unavailable approval grants nothing.

`revoke_write_dir({ path? })`

Withdraws one grant, or every grant of the session, and removes it from the
index so it stays revoked.

## Persistence

Grants are written to `$DSH_HOME/storages/folder_grant.json`, keyed by the
session's working directory, and re-registered before each model step. A later
conversation in that directory — and a subagent started from it — therefore gets
the scope back without another approval, and restarting the host restores it
from disk.

Set `perWorkspace: false` on the plugin row to key grants by session id
instead; the grant then applies to that one conversation only.

A grant whose directory disappeared is dropped instead of being restored: the
sandbox builds its allow-list by stat-ing every extra root and throwing on the
first unreadable one, so a dead entry would break `write` and `edit` for the
whole session.

## Limits

- **Windows**: the grant covers the sandboxed file tools (`write`, `edit`).
  Sandboxed shell commands (`pwsh`) keep their original boundary, because
  Windows process confinement ignores extra roots.
- **Scope**: only sessions sharing that working directory. A conversation in
  another directory and the user's own shell are unaffected.
- **Not covered**: file-reference completion (`@`), the Files sidebar tree, the
  changed-files card, LSP, and skill discovery all stay anchored to the session
  working directory. This plugin widens write permission only.
- **Forbidden targets**: the DSH data directory (`$DSH_HOME`) is never
  grantable, and the session workspace itself is refused as redundant.
- **Cap**: 16 directories per working scope by default. `maxRoots` on the plugin
  row changes it; the count includes roots configured elsewhere on the host.
