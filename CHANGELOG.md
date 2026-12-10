# Changelog

All notable changes to this plugin. One section per published version; every
released tarball is archived under `_releases/<version>/`.

## 0.2.0

Fixes a defect and a crash-class hazard.

- **Lifecycle**: the two tool registrations are now created inside
  `ctx.effect()`, and the effect returns their disposers. Unloading or
  reloading the plugin no longer leaves a stale tool registration behind.
- **Deleted directories**: a granted directory that disappears used to stay in
  the session's extra-root list. The sandbox derives its allow-list by
  `realpath`/`stat` on every extra root and throws `SANDBOX_INVALID_ROOT` on the
  first unreadable one, which broke `write`/`edit` for the whole session. Stale
  grants are now withdrawn before each model step (`agent/pre-step`) and again
  at the start of every tool call.
- **Resume**: grants recorded for a superseded Session object are dropped
  instead of lingering.
- **New tool**: `revoke_write_dir` withdraws one grant, or every grant of the
  session, so a bad entry can be cleared without starting a new session.
- **New result field**: `grant_write_dir` reports `revoked` (stale grants
  cleared during the call) alongside `granted`.

## 0.1.0

First working version.

- One approval-gated tool, `grant_write_dir`, that calls
  `ctx.sandboxPolicy.registerWritableRoot(session, path)` after the human
  approves.
- Rejects relative paths, missing paths, non-directories, and symlinks before
  asking for approval.
- Reads the policy back through `resolve()` and reports the roots actually in
  force.
