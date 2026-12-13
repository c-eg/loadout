# Build, CI, and Workflow Gotchas

Non-obvious constraints not explained by config files.

- **TypeScript pinned to `~6.0.3`**: `vue-tsc` breaks on TypeScript 7; keep TypeScript on the 6.0 line until `vue-tsc` supports 7.
- **Preload must emit CommonJS (`.cjs`)**: Electron's sandboxed preload script cannot load ESM; keep `preload` configured for CJS `.cjs` output.
- **Ubuntu Electron sandbox**: GitHub's Ubuntu runners restrict unprivileged user namespaces via AppArmor, so CI disables `kernel.apparmor_restrict_unprivileged_userns` before launching Electron under `xvfb-run`.
- **Windows staging-rename locks**: Windows Defender and Search Indexer transiently lock freshly written staging files and folders, causing `fs.rename` to throw `EPERM`, `EACCES`, or `EBUSY`. Commit staging writes via `renameWithTransientLockRetry` in `src/core/storage/atomic-rename.ts` (`overwrite: "replace"` for files, `overwrite: "forbid"` for create-only folders) and remove the staging path on failure.
- **Worktree diff base for `/code-review`**: Anchor `/code-review` on `origin/main` (after fetching) because local `main` in git worktrees can lag behind `origin/main`.
- **Cross-OS Electron changes**: Open a draft PR early so CI verifies macOS and Linux builds and E2E tests before handoff.
