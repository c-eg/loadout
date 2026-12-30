# Build, CI, and Workflow Gotchas

Non-obvious constraints not explained by config files.

- **TypeScript pinned to `~6.0.3`**: `vue-tsc` breaks on TypeScript 7; keep TypeScript on the 6.0 line until `vue-tsc` supports 7.
- **Preload must emit CommonJS (`.cjs`)**: Electron's sandboxed preload script cannot load ESM; keep `preload` configured for CJS `.cjs` output.
- **Electron 45 lazy binary download & `ELECTRON_RUN_AS_NODE`**: `electron@45` has no `postinstall` script and downloads its binary lazily on `require('electron')`, while `electron-vite@6` reads `node_modules/electron/path.txt` directly (`Error: Electron uninstall`) and inherits `ELECTRON_RUN_AS_NODE` from Electron-hosted terminals. Keep `dev`/`start` routed through `scripts/run-electron-vite.mjs` and `node --eval "require('electron')"` ahead of `test:e2e` in `package.json`.
- **Ubuntu Electron sandbox**: GitHub's Ubuntu runners restrict unprivileged user namespaces via AppArmor, so CI disables `kernel.apparmor_restrict_unprivileged_userns` before launching Electron under `xvfb-run`.
- **macOS runner-acquisition timeouts**: A `Test (macos-latest)` job that ends `cancelled` after ~15 minutes with 0 steps and a `"The job was not acquired by Runner of type hosted even after multiple attempts"` annotation is a GitHub `macos-arm64` capacity shortage, not an Electron hang; retry only the failed job with `gh run rerun <id> --failed`.
- **Windows file-lock retries**: Windows Defender and Search Indexer transiently lock freshly written files and folders, causing `rename` and `rm` to throw `EPERM`, `EACCES`, `EBUSY` (and `ENOTEMPTY` on recursive delete). Route renames in `src/core`, `src/main` and their tests through `renameWithTransientLockRetry` in `src/core/storage/atomic-rename.ts` (`overwrite: "replace"` for files, `overwrite: "forbid"` for create-only folders) and deletions through `removeWithTransientLockRetry` in `src/core/storage/remove-with-retry.ts` (enforced by `.oxlintrc.json`).
- **Headless Electron** — Playwright, CI and recognised agent shells default to offscreen rendering in unpackaged builds. Offscreen rendering keeps animation frames running even on hidden Windows desktops. `LOADOUT_HEADLESS=1` forces it and `0` opts into a visible window for interactive debugging. Packaged builds ignore the override. For the off-display Windows capture exception see [Screenshots](screenshots.md).
- **Worktree diff base for `/code-review`**: Anchor `/code-review` on `origin/main` (after fetching) because local `main` in git worktrees can lag behind `origin/main`.
- **Profile isolation** — Smoke tests pass `--user-data-dir` as a temporary root. Development uses `Loadout Development` and packaged builds use `Loadout Desktop` under that root. The unpackaged suite also redirects Electron's `appData` in a test-only preload to exercise default packaged startup. Screenshot captures redirect both `appData` and `userData` for compatibility with earlier builds. `e2e/capture-session.spec.ts` covers both conventions, with `e2e/legacy-capture-main.cjs` standing in for earlier builds. An explicit profile root alone does not isolate real Targets.

## Commit and PR checks

The pre-commit hook formats staged files and lints staged source files. It hides lint warnings and leaves fixes to you. Run `pnpm check` for the complete static checks and Vitest suite, with warnings.

- **Unused code** — Knip follows imports, so it reports a file that is only started by path. Add that file to `entry` in `knip.json` by its own name, since a pattern also hides unused files.
- **Large commits on Windows** — the hook can fail with `The command line is too long` at around 100 files. Commit in smaller parts.
- **Upgrading oxlint** — its JS plugins are in alpha. After an upgrade, check that `@stylistic` and `loadout/*` rules still report violations.
- **Type-aware lint** — it covers `.ts` and script files, not `.vue`. Turning it on also brought in rules from the enabled categories. The `typescript/*` rules set to `off` are the ones the code doesn't follow.

[CI](../../.github/workflows/ci.yml) uses [path filters](../../.github/filters.yml) to compare the PR merge with its base, including both sides of a rename. A newer push cancels obsolete work on that PR.

- Docs, glossary and README images alone run the formatting check.
- Code changes run `pnpm check` and `pnpm test:smoke` in parallel on Windows.
- UI, bridge, test harness and dependency changes also run `pnpm test:accessibility` and the [Chromium layout tests](testing.md#chromium-layout-tests).
- Packaging changes add installer tests on the affected platforms. Shared packaging changes exercise both Windows and Linux. PRs retain wizard captures and failure diagnostics. Use **Verify downloads** for downloadable builds.

The required GitHub Actions check keeps its name, **Test (windows-latest)**, and reports the combined result. It blocks failed and cancelled jobs and allows jobs skipped by the path filters. Keep the PR up to date with `main`. Choose **Enable auto-merge** on a PR when it should merge as soon as its requirements pass. There is no second CI run on merge.

Choose **Actions → CI → Run workflow** on a reviewed branch for the full Vitest, Electron and Chromium suites. Release preparation includes these suites. Nothing runs on a schedule.

### Playwright failures

Start with the failed step's log. Under **Artifacts**, look for `Playwright-<job>-attempt-<number>` for `electron`, `accessibility` or `renderer`. Installer checks use the OS in place of the job name. GitHub keeps these diagnostics for three days. A failure before Playwright starts leaves only the job log.

Extract the artifact and read `error-context.md` for the failed assertion and any page snapshot. Open `trace.zip` with `pnpm exec playwright show-trace path/to/trace.zip` to inspect the order and timing of the steps. For Electron, check the error report for the visible controls and notifications even if the trace has no screenshots.

## Verify downloads on demand

1. Open **Actions → Verify downloads → Run workflow**. Select the reviewed branch containing [the workflow](../../.github/workflows/package.yml). GitHub fixes the run to that revision. Confirm its commit SHA in the run summary.
2. Leave **Also build and verify the Linux x64 AppImage** unchecked for Windows only, or select it to test both platforms. Choose **Run workflow**. No tag is required. This creates no tag, draft or release.
3. Wait for every selected job to pass. Each runs on a fresh hosted desktop with temporary profiles and a local GitHub fixture. Linux uses Xvfb. If Linux fails, the run fails even if Windows passes. Fix the failure or start a separate Windows-only run.
4. Under **Artifacts** on the successful run, download and extract **Loadout-Windows-x64** and, if selected, **Loadout-Linux-x64**. Each ZIP contains one download and its matching `.sha256` file. Compare the extracted file's SHA-256 with the tested build's checksum in the run summary before opening it.

From a checkout with GitHub CLI, substitute the reviewed branch for `main`. Change `include_linux=false` to `include_linux=true` to request both platforms. Use the run ID from the Actions URL in the download command.

```sh
gh workflow run package.yml --ref main -f include_linux=false
gh run download RUN_ID --pattern 'Loadout-*' --dir downloads
```

On Windows, run `Get-FileHash .\Loadout-<version>-Windows-x64.exe -Algorithm SHA256` in the extracted folder, substituting the actual version. On Linux, run `sha256sum --check Loadout-*-linux-x86_64.AppImage.sha256` in its folder. A matching checksum confirms the file contents. These unsigned test downloads expire after 14 days.

[Signed-in repository readers](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts) can download both test builds and [Playwright failure diagnostics](#playwright-failures).

Use this standalone check for test downloads. Release preparation invokes the same read-only packaging workflow itself. You can skip the standalone run when preparing a release.

### Verification record

Record the run URL and attempt, commit SHA, version, OS, filenames, SHA-256 values and results in the candidate's issue. For each manual check record the desktop, warnings and outcome, including anything still pending. Keep account details and credentials out of CI and evidence.

- **Windows** — Follow the [standard-user installation guide checks](#manual-checks-for-the-installation-guide), including the folder picker, elevation, Start, Settings removal and data after reinstall.
- **Linux, when selected** — Record the [graphical AppImage check](#linux-appimage) and passing install, launch, upgrade, reinstall and data-preservation results for that candidate before including it in a release.
- **Each selected platform** — [Connect and disconnect GitHub CLI](#manual-github-check) by hand, using the installed executable or downloaded AppImage.

For [#74](https://github.com/c-eg/loadout/issues/74), record the [first Windows-only run after merge](../research/manual-workflow-validation.md) before closing the issue.

## Prepare and publish a release

1. Merge the reviewed changes, including a new `package.json` version, into `main`. Leave tagging to the workflow.
2. Open **Actions → [Prepare release](../../.github/workflows/release.yml) → Run workflow** on **main**. Windows x64 is always included. Select **Also build and verify the Linux x64 AppImage** to include Linux. Confirm the run's commit SHA.
3. The workflow checks for conflicts, then runs full regression and package verification in parallel at that SHA. Once all selected checks pass, it rechecks each download's SHA-256, creates the version tag (for example `v0.3.0`) and uploads those exact files to a draft. Pushing a tag does not trigger any workflow.
4. Review the [draft](https://github.com/c-eg/loadout/releases). Confirm its tag, commit, generated notes and supported downloads. Expect `Loadout-<version>-Windows-x64.exe` and optionally `Loadout-<version>-linux-x86_64.AppImage`, each with a matching `.sha256`. Compare the assets with the run summary and complete the [manual checks](#verification-record) for each platform. A maintainer chooses **Publish release**.

If an upload is interrupted, check Releases for a partial draft. The workflow never replaces an existing draft or published release. Review and discard only an incomplete draft before retrying. Rerun the failed jobs in the same run to keep the tested SHA and artifacts. An existing tag is accepted only when it still points to that commit.

Run `pnpm exec vitest run scripts/release.test.ts` to rehearse with temporary downloads and a simulated GitHub CLI. This covers tag conflicts, missing or changed files, reruns and both draft asset lists without creating a tag or release.

## Packaged desktop checks

On the target OS, use Node.js 24 and the pinned pnpm version. Run `pnpm install --frozen-lockfile` and `pnpm package:dir`. The first build needs network access for Electron and builder tools. This runs electron-vite and electron-builder with publishing disabled. It needs no tag, publisher identity or release. Windows keeps executable metadata without signing. macOS uses a local ad hoc signature without notarization.

| Host                | Executable relative to the checkout                 |
| ------------------- | --------------------------------------------------- |
| Windows x64         | `dist/win-unpacked/Loadout App.exe`                 |
| macOS Apple silicon | `dist/mac-arm64/Loadout.app/Contents/MacOS/Loadout` |
| macOS Intel         | `dist/mac/Loadout.app/Contents/MacOS/Loadout`       |
| Linux x64           | `dist/linux-unpacked/loadout`                       |

Keep the whole application directory together. The archive includes the main bundle, CommonJS preload, renderer assets and runtime dependencies. Electron-builder uses the generated Midnight Blue Fold PNG for Linux and converts it to ICO on Windows and ICNS on macOS. The installer, Windows AppUserModelID and Linux desktop name share the [permanent application ID](../adr/0011-stable-application-identifier.md). The packaged [Electron fuses](https://www.electronjs.org/docs/latest/tutorial/fuses) restrict app loading to `app.asar` and disable RunAsNode and Node environment options. Playwright requires the main-process inspector.

By default, packaged launches use `Loadout Desktop` under Electron's app data directory. The previous source-run profile (`loadout`) stays separate even on case-insensitive filesystems. **Use a disposable profile for every verification run.** A separate profile still detects the current account's real Skills Folders. Use a disposable OS account when testing manually.

### Automated smoke

Run `pnpm test:packaged` on an isolated graphical desktop, such as a disposable Windows or macOS VM. The test opens **visible** windows. Packaged Loadout ignores `LOADOUT_HEADLESS`. The regular `pnpm test:e2e` command launches only unpackaged Electron. Installer jobs use disposable hosted runners.

On Linux, run as an unprivileged user on a runner that allows Chromium's sandbox. On [Ubuntu hosts with AppArmor restrictions](https://ubuntu.com/blog/ubuntu-23-10-restricted-unprivileged-user-namespaces), the executable needs permission to create user namespaces. Use a suitably configured disposable runner or an AppArmor profile for that binary. Keep the sandbox enabled.

```sh
xvfb-run -a -s "-screen 0 1280x1024x24" pnpm test:packaged
```

To check another build, set `LOADOUT_EXECUTABLE` in the test runner's environment to the absolute path of the installed Windows executable, the binary inside a copied Mac app, or the executable AppImage itself. Run the same test without rebuilding. Verify the installation or copy step separately. The runner supplies a temporary home and `--user-data-dir`, checks the profile before changing Appearance, restarts against that profile, then removes it. It needs no GitHub account.

### Linux AppImage

Use a disposable Linux x64 desktop or VM as a regular user. Only add Linux instructions to the README once the candidate passes verification and the release includes it.

You need a file manager that can launch executables, [AppImage mounting via FUSE](https://github.com/AppImage/type2-runtime) (`/dev/fuse` and a working mount helper) and a desktop that allows [Electron's sandbox](https://docs.appimage.org/user-guide/troubleshooting/electron-sandboxing.html) to create unprivileged user namespaces. Some distributions, including Ubuntu 24.04 with standard AppArmor restrictions, may block launch. Keep system protections enabled. Builder's default launcher can silently disable Chromium's sandbox when its `unshare` probe fails. Keep the executable bit on `scripts/AppRun`, which replaces that launcher.

For **on-demand verification only**, the runner also needs Node.js 24, the pinned pnpm, Bash, `desktop-file-utils`, Xvfb, xauth and an executable temporary directory. Start in a clean checkout with the usual Electron desktop libraries installed.

```sh
pnpm install --frozen-lockfile
pnpm package:linux
xvfb-run -a -s "-screen 0 1280x1024x24" pnpm test:appimage
```

Collect only `dist/Loadout-<version>-linux-x86_64.AppImage`. No tag or publishing credentials are needed. To retest the downloaded candidate from the same build, append its path to the last command. The script restores execute permission on a temporary copy, validates the desktop entry and compares the PNG with the generated Fold. It runs the shared packaged smoke against the whole AppImage with a failing `unshare` command on PATH. The kernel must still allow Chromium to create namespaces.

The script builds a temporary `0.0.0-test` predecessor from the same bundles. Playwright seeds an earlier profile and a Claude Code Skills Folder, verifies a fresh Library and Unmanaged copy, then replaces, deletes and reinstalls the AppImage. It checks the running versions, Library files, Source metadata, Appearance, enabled Target, Modified and Unmanaged files, and the untouched earlier profile. The Core Engine seeds Skills offline against a local fake GitHub while the app is closed.

**Graphical check**

1. Save the unsigned candidate in a folder where you can run programs. Check its origin and checksum. Start with no execute bit. File managers may display a generic icon or warn about untrusted software.
2. Right-click the file and open **Properties → Permissions**. In Thunar, select **Allow this file to run as a program**. Close Properties and double-click the file. Confirm Loadout opens directly with the expected branding and working window controls.
3. Check first launch (choose AI tools and add a Skill from a repository). To upgrade, quit Loadout, replace the AppImage and allow the new file to run. To uninstall, quit and delete the AppImage. Confirm the profile and Skills in Targets survive upgrading and reinstalling. Record the desktop, runtime, warnings and results with the build.

**Local verification, 2026-12-18**. Loadout 0.1.0 on Ubuntu 24.04.5 x86_64 under WSL 2, Openbox, Thunar 4.18.8 and Xvfb. FUSE 3 worked without libfuse2. User namespaces were available. A local HTTP download matched the built file's SHA-256. Thunar warned about untrusted programs, allowed execution in Properties and opened Loadout by double-click with no Git, Node.js or pnpm on PATH. The Library opened with the Fold and native controls, and Close quit the app. All three packaged tests passed, including a fresh launch of the candidate with an earlier profile present. A separate run with user namespaces denied to the extracted payload aborted at Chromium's sandbox check. This environment did not exercise stock Ubuntu Desktop's AppArmor policy.

### Windows x64 installer

Use a disposable Windows x64 desktop with a signed-in user, the default per-user Programs folder and Windows PowerShell. The checks open real windows, install into the current account and write its Start menu, registry and installer cache. A temporary Electron profile alone does not isolate those changes. Use an account without an existing Loadout installation and keep it free of other Loadout processes.

After the dependency setup above, run `pnpm.cmd test:win` on demand. It runs `pnpm package:win` first. Use `pnpm.cmd package:win` on its own for a build without installation or verification. CI runs installer checks only for packaging changes, on demand and during release preparation.

The runner uses Windows PowerShell with a process-scoped execution policy and the Windows .NET Framework compiler. Group Policy still applies. Use a fresh account with no Loadout profiles, shortcut or cache. **The interactive test deletes the default packaged profile.** It drives native controls with Windows UI Automation. Verify downloads and the release workflow both require this suite. Native captures are under `test-results/**/wizard` and in the three-day Windows wizard artifact.

For unattended operation use `/S` on setup or the registered uninstaller. Wait for the launcher to exit before checking registration or reinstalling. Exit 20 indicates a blocked repair, 21 a shutdown timeout and 22 an invalid destination. Silent uninstall keeps profiles even with the old `--delete-app-data` switch. Cache-only failure logs to `%TEMP%\Loadout-uninstall.log` and returns success.

Keep only `dist/Loadout-<version>-Windows-x64.exe` as the Windows download. The version comes from `package.json`. Neither command publishes anything. The test uses the same application output to build a local 0.0.0 installer under `dist/baseline`, with the `Loadout.exe` name that releases up to 0.3.0 used. It silently installs that version in a custom folder with spaces, upgrades without specifying a path and verifies that Loadout stayed in the chosen folder. It opens the Start shortcut, runs the shared packaged smoke, uninstalls, reinstalls in the default folder and uninstalls again. It checks for a single per-user Settings entry, the shortcut target, desktop and startup entries, and removal of the install directory.

The test redirects the home and profile root. A Modified copy from the earlier source-run Library should appear under **Added outside Loadout** on first launch. With Loadout closed, the Core Engine installs another Skill from a local GitHub fixture into the packaged profile. The test edits that copy and checks the installed app's Source metadata, Appearance, Target and Modified and Unmanaged states, plus the files on disk. No live account is needed.

#### Windows tray and sign-in checks

Use the installed app on a disposable standard-user desktop with a temporary Library. The installer test checks the login command, including the custom profile, preserves a Task Manager disablement across an upgrade and folder move, and verifies uninstall removes the entry. Reinstall leaves startup off until the user opts in again. Exit Loadout from the tray before upgrading or removing it. These steps cover Windows sign-in, Explorer and notification delivery.

1. After a fresh install, confirm Loadout is absent from Startup apps and all three switches under **Settings → Windows** are off. Enable only **Start Loadout with Windows**. Sign out and back in. Expect one tray icon and no window or taskbar button.
2. Double-click the icon. Minimise to the taskbar, then close and confirm the icon disappears. Open Loadout from Start. Enable both tray actions and check that minimise and close each remove the taskbar button. Restore the same screen by launching from Start and by double-clicking the icon.
3. With a pending Skill revision and **Let me choose** selected for new versions, hide Loadout. Select **Check for Skill Updates** from the tray. Expect one Windows notification without a window opening. Click it and verify **Updates** opens and lists the new version.
4. Select **Exit Loadout**. Verify that the process exits and the next sign-in still starts silently. Disable startup, exit and sign in again. Expect no Loadout process. Disable both remaining switches before continuing installer checks.

#### Manual checks for the installation guide

Use a disposable **standard user** account without developer tools. Record Windows version, artifact versions, scaling, warnings and results. A hosted Windows run alone cannot establish that setup works without elevation. Run the following at 100% and 150% scaling, including keyboard-only navigation and Narrator. Check the Fold artwork, readable text, focus order, accessible names and absence of clipped controls. Capture the location, Finish, uninstall and recovery dialogs for the implementation PR.

1. Disconnect from the network. Install the baseline. Check **Install Loadout**, its version, the per-user default, rejection of a populated or unwritable folder and no elevation. Use **Browse** to choose an empty folder with spaces. Leave desktop shortcut creation off. Clear **Run Loadout** and verify no launch.
2. Launch from Start. Set up a disposable Library, a Library-only Skill, a Synced copy, a Modified copy and an Unmanaged Skill. Back them up. Enable startup and Close to tray. Begin applying a Skill update and hide the window. Open the current installer. Browse, then cancel the close prompt. Confirm the app still runs. Accept on retry and check the write finishes before replacement.
3. Move the app on upgrade. Confirm one Start and Installed apps entry, unchanged startup options and a matching desktop shortcut when selected. **Finish** should launch once. Reconnect and click **View release notes**. Only that click should open the browser, at `https://github.com/c-eg/loadout/releases/tag/v<installed-version>`. Check renamed, deleted, custom-argument and differently targeted shortcuts through replacement and uninstall.
4. Check **Reinstall**, **Replace** for differing prereleases or missing version, and **Downgrade**. Press Enter to decline the warning, then accept on retry. With a pre-shutdown-protocol build running, verify manual exit instructions and retry. With a stalled build, wait 30 seconds, cancel and verify files and registration, then retry after exit. With Loadout closed, install the published v0.2.0 build over the candidate in the same folder, then upgrade back. v0.3.0 needs an uninstall first, because its setup only looks for `Loadout.exe` and stops with a blocked repair. Repeat with `/S` and an install path containing spaces. Verify the installed version, registration and retained fixture data after each replacement.
5. Move the installed folder aside. Try repair with a sentinel in its place, even with a different destination. **Open folder** should show the old folder. Move the sentinel out, retry, verify downgrade consent and shortcuts, then repeat with the folder absent.
6. Remove through **Settings → Apps → Installed apps**. Decline data deletion and verify retention on reinstall. Repeat with confirmed deletion and a locked profile file. Inspect the named folder, release the lock and retry. Verify the default profile and cache are gone, protected profiles and AI Tool files match backups and the surviving copies appear under **Added outside Loadout** after turning their AI tools back on.

The installer is unsigned. A browser download can trigger a [Microsoft Defender SmartScreen warning](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation) or be blocked by policy. Verify the source and compare the SHA-256 checksum with the release before opening it. A match checks the file against the published bytes and does not authenticate the publisher. If Windows blocks it or the source is in doubt, stop. Leave system protections enabled.

**Guide verification, 2026-12-19**. On Windows 11 Pro, the [Windows-only verification run](https://github.com/c-eg/loadout/issues/74#issuecomment-7856390814) supplied `Loadout-0.1.0-Windows-x64.exe` and its `.exe.sha256` file. The README checksum command matched the checksum. The installer was unsigned and opened at **Choose Install Location** with the default folder above, **Browse** and **Install**. Setup was cancelled before installation.

The packaged app extracted from that installer passed the smoke test on a hidden desktop. With temporary profiles and Target files, first launch showed an earlier copy as Unmanaged after enabling its Target. Keyboard cleanup rejected a changed Skill count, returned focus to the Target menu button and succeeded on retry. It removed only Synced copies. With the profile set aside, both the Modified and Unmanaged copies appeared as Unmanaged. The linked run covers automated installation, Start, upgrade, removal and reinstall. Interactive installation as a standard user, browser warnings, Windows Settings removal and a live GitHub CLI connection still need manual checks.

### Manual GitHub check

Use an OS account signed in through [GitHub CLI](https://cli.github.com/) 2.40 or later. Loadout only reads from it. Quit Loadout, then launch the installed Windows executable or the downloaded AppImage with `--user-data-dir=<absolute path to a new temporary directory>`. On macOS and Linux also launch it from the desktop, which may not have the `PATH` a terminal does. On Windows, adjust the default installation path below if you chose another folder.

```powershell
$profileDir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP (New-Guid))
& "$env:LOCALAPPDATA\Programs\loadout\Loadout App.exe" "--user-data-dir=$($profileDir.FullName)"
```

1. In **Settings → GitHub** choose **Connect GitHub CLI**. Confirm no console window flashes and the active account's name appears. Keep credentials out of logs, screenshots and CI.
2. Add a Skill from a private repository. Confirm `github-connection.json` under `Loadout Desktop` in the temporary directory holds only the account's name. Quit completely, launch with the same directory and confirm the account returns.
3. Choose **Disconnect**. Confirm the file disappears, Settings stays disconnected after another restart and `gh auth status` still shows the account. Quit and remove only the disposable profile.

For a missing, outdated or signed-out GitHub CLI and tokens that expire, run `pnpm exec vitest run src/core/github`. The Core Engine tests use a fake GitHub CLI, including an anonymous public Skill installation. `src/core/github-cli.test.ts` starts a fake `gh` program, built on Windows with the .NET Framework compiler that ships with it.
