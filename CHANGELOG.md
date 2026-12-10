# Changelog

All notable changes to this plugin. One section per published version; every
released tarball is archived under `_releases/<version>/`.

## 0.4.1

Fixes the host-data guard, which was not actually guarding anything.

- `isHostDataPath` compared against `process.env.DSH_HOME` only. The harness
  injects that variable into shell children, not necessarily into the host
  process, so the candidate list was usually empty and the data directory was
  grantable. Verified against a live host: granting `~/.dsh` was accepted.
- The guard now takes candidate spellings from `index.js`: `DSH_HOME` when
  present, then the directory containing both `profiles/` and `storages/`
  located by walking up from the installed package, then `~/.dsh`. Candidates
  are realpath-canonicalized.
- Any path with a `.dsh` segment is refused as well, so a custom host-home
  location the host never reveals still cannot be granted.
- Tests: the guard is now exercised without touching `process.env`, plus a case
  for an empty candidate list.

## 0.4.0

> The 0.3.0 functional work and the 0.4.0 packaging work ship in this one
> artifact. There is no separate 0.3.0 release.

### Persistence

- Grants are recorded in `$DSH_HOME/storages/lightweight_roots.json`, keyed by
  session id, written atomically (sibling temp file + rename).
- `agent/pre-step` restores a resumed session's grants before the next model
  step, and drops entries whose directory no longer resolves.
- Revocation removes the persisted entry, so it stays revoked across resumes.

### Safety

- The DSH data directory (`$DSH_HOME`) and everything below it is never
  grantable.
- The session workspace itself is refused as redundant.
- 16 directories per session.
- A repeated grant returns `already-granted` without a second approval.

### Structure

- Split into `index.js` (host wiring) and `tools.js` (pure logic importing only
  Node built-ins), so the suite runs without a harness.
- 15 `node:test` cases covering persistence, restore, pruning, revocation,
  validation, the host-data guard, the limit, and a corrupt index.
- `scripts/release.mjs` packs into `_releases/<version>/` and refuses to
  overwrite.

### Packaging

- Bundle metadata: `locale/en.json`, `locale/zh.json`, `icon.svg`,
  `docs/DETAIL.md`.
- `engines.dsh` (`>=0.2.1-rc.1 <0.3.0-0`) so an unsupported host refuses the
  install instead of half-loading.
- `README.md` with the capability boundary table.

## 0.2.0

Fixes a defect and a crash-class hazard.

- **Lifecycle**: tool registrations are created inside `ctx.effect()` and the
  effect returns their disposers, so unloading the plugin unregisters them.
- **Deleted directories**: a granted directory that disappears used to stay in
  the session's extra-root list. The sandbox derives its allow-list by
  `realpath`/`stat` on every extra root and throws `SANDBOX_INVALID_ROOT` on the
  first unreadable one, which broke `write`/`edit` for the whole session. Stale
  grants are withdrawn before each model step.
- **New tool**: `revoke_write_dir`, single path or every grant of the session.
- `grant_write_dir` reports `revoked` alongside `granted`.

## 0.1.0

First working version.

- One approval-gated tool, `grant_write_dir`, calling
  `ctx.sandboxPolicy.registerWritableRoot()` after approval.
- Rejects relative paths, missing paths, non-directories, and symlinks before
  asking for approval.
