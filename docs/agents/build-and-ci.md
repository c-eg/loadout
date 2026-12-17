# Build, CI, and Workflow Gotchas

Non-obvious constraints not explained by config files.

- **TypeScript pinned to `~6.0.3`**: `vue-tsc` breaks on TypeScript 7; keep TypeScript on the 6.0 line until `vue-tsc` supports 7.
- **Preload must emit CommonJS (`.cjs`)**: Electron's sandboxed preload script cannot load ESM; keep `preload` configured for CJS `.cjs` output.
- **Electron 45 lazy binary download & `ELECTRON_RUN_AS_NODE`**: `electron@45` has no `postinstall` script and downloads its binary lazily on `require('electron')`, while `electron-vite@6` reads `node_modules/electron/path.txt` directly (`Error: Electron uninstall`) and inherits `ELECTRON_RUN_AS_NODE` from Electron-hosted terminals. Keep `dev`/`start` routed through `scripts/run-electron-vite.mjs` and `node --eval "require('electron')"` ahead of `test:e2e` in `package.json`.
- **Temporarily Windows-only CI**: While the repository is private, `.github/workflows/ci.yml` runs only `windows-latest` (`ubuntu-latest` and `macos-latest` are paused to avoid private-repo Actions cost and macOS runner queue delays). Keep the Linux-conditional steps in `ci.yml` intact so re-enabling both runners once the repo is public stays a one-line matrix change. When those runners return, restore the draft PR handoff rule in `AGENTS.md` for Electron and OS-specific changes so macOS and Linux checks run before handoff.
- **Ubuntu Electron sandbox**: GitHub's Ubuntu runners restrict unprivileged user namespaces via AppArmor, so CI disables `kernel.apparmor_restrict_unprivileged_userns` before launching Electron under `xvfb-run`.
- **macOS runner-acquisition timeouts**: A `Test (macos-latest)` job that ends `cancelled` after ~15 minutes with 0 steps and a `"The job was not acquired by Runner of type hosted even after multiple attempts"` annotation is a GitHub `macos-arm64` capacity shortage, not an Electron hang; retry only the failed job with `gh run rerun <id> --failed`.
- **Windows file-lock retries**: Windows Defender and Search Indexer transiently lock freshly written files and folders, causing `rename` and `rm` to throw `EPERM`, `EACCES`, `EBUSY` (and `ENOTEMPTY` on recursive delete). Route renames in `src/core`, `src/main` and their tests through `renameWithTransientLockRetry` in `src/core/storage/atomic-rename.ts` (`overwrite: "replace"` for files, `overwrite: "forbid"` for create-only folders) and deletions through `removeWithTransientLockRetry` in `src/core/storage/remove-with-retry.ts` (enforced by `.oxlintrc.json`).
- **Headless Electron** — Playwright, CI and recognised agent shells default to offscreen rendering in unpackaged builds. Offscreen rendering keeps animation frames running even on hidden Windows desktops. `LOADOUT_HEADLESS=1` forces it and `0` opts into a visible window for interactive debugging. Packaged builds ignore the override. For the off-display Windows capture exception see [Screenshots](screenshots.md).
- **Worktree diff base for `/code-review`**: Anchor `/code-review` on `origin/main` (after fetching) because local `main` in git worktrees can lag behind `origin/main`.
- **Profile isolation** ? Smoke tests pass `--user-data-dir` as a temporary root. Development uses `Loadout Development` and packaged builds use `Loadout Desktop` under that root. The unpackaged suite also redirects Electron's `appData` in a test-only preload to exercise default packaged startup. Screenshot captures redirect both `appData` and `userData` for compatibility with earlier builds. An explicit profile root alone does not isolate real Targets.

## Packaged desktop checks

On the target OS, use Node.js 24 and the pinned pnpm version. Run `pnpm install --frozen-lockfile` and `pnpm package:dir`. The first build needs network access for Electron and builder tools. This runs electron-vite and electron-builder with publishing disabled. It needs no tag, publisher identity or release. Windows keeps executable metadata without signing. macOS uses a local ad hoc signature without notarization.

| Host                | Executable relative to the checkout                 |
| ------------------- | --------------------------------------------------- |
| Windows x64         | `dist/win-unpacked/Loadout.exe`                     |
| macOS Apple silicon | `dist/mac-arm64/Loadout.app/Contents/MacOS/Loadout` |
| macOS Intel         | `dist/mac/Loadout.app/Contents/MacOS/Loadout`       |
| Linux x64           | `dist/linux-unpacked/loadout`                       |

Keep the whole application directory together. The archive includes the main bundle, CommonJS preload, renderer assets and runtime dependencies. Electron-builder uses the generated Midnight Blue Fold PNG for Linux and converts it to ICO on Windows and ICNS on macOS. Keep the identifier in [ADR-0011](../adr/0011-stable-application-identifier.md) consistent with the Windows AppUserModelID and Linux desktop name.

### Automated smoke

Run `pnpm test:packaged` on an isolated graphical desktop, such as a disposable Windows or macOS VM. On Linux use `xvfb-run -a -s "-screen 0 1280x1024x24" pnpm test:packaged`. The test opens **visible** windows. Packaged Loadout ignores `LOADOUT_HEADLESS`. The regular `pnpm test:e2e` and routine CI only launch unpackaged Electron.

To check another build, set `LOADOUT_EXECUTABLE` in the test runner's environment to the absolute path of the installed Windows executable, the binary inside a copied Mac app, or the executable from an extracted AppImage. Run the same test without rebuilding. Verify the installation or copy step separately. The runner supplies a temporary home and `--user-data-dir`, checks the profile before changing Appearance, restarts against that profile, then removes it. It needs no GitHub account.

### Manual GitHub check

Use a disposable OS account with strong storage available. Launch the executable above directly with `--user-data-dir=<absolute path to a new temporary directory>`. For example, in PowerShell:

```powershell
$profileDir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP (New-Guid))
& .\dist\win-unpacked\Loadout.exe "--user-data-dir=$($profileDir.FullName)"
```

1. In Settings choose **Sign in with GitHub**. Enter the code at [GitHub's device page](https://github.com/login/device) and review the app and permissions. Keep credentials and codes out of logs, screenshots and CI.
2. Confirm the account appears and `github.enc` exists under `Loadout Desktop` inside the temporary directory. Quit completely, launch with the same directory and confirm the account returns.
3. Sign out. Confirm the file disappears and Settings stays signed out after another restart. Quit and remove only the disposable profile. Local sign-out leaves [GitHub app authorization](https://github.com/settings/apps/authorizations) in place.

For unavailable storage and credential failures, run `pnpm exec vitest run src/core/github-sign-in.test.ts`. The Core Engine tests use a fake account and secret store, including an anonymous public Skill installation. The unpackaged Linux smoke also exercises Electron's basic password store.
