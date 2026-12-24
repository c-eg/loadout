<h1 align="center">Loadout</h1>

<p align="center">The open-source desktop manager for AI skills.</p>

<p align="center">
  <a href="#get-started"><strong>Get started</strong></a> ·
  <a href="#supported-ai-tools">Supported AI tools</a> ·
  <a href="#github-access">GitHub access</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./.github/readme/hero-light.png" />
    <img src="./.github/readme/hero-light.png" width="100%" alt="The OpenAI Codex page in Loadout’s Library. A list of AI tools beside it shows how many Skills each has. Eight of eleven Skills are on, with a switch for each Skill from acme/dev-tools." />
  </picture>
</p>

Install a **Skill** from GitHub once, then choose which [AI tools](#supported-ai-tools) get a copy. Loadout tracks each Skill's version and repository in your local **Library** so you can update it across AI tools without losing local edits.

## What you get

- **Add one Skill or several.** Paste a GitHub link, look through the files and any script warnings, then tick the Skills you want and the AI tools that should get them. Public repositories work without Git, a terminal or a GitHub account.
- **See each AI tool on its own page.** The **Library** lists your AI tools down the side with how many Skills each has. Choose one to turn its Skills on or off. **All Skills** shows everything, wherever it's on.
- **Set up another AI tool in one step.** A new AI tool asks which Skills it should get: every Skill, everything from some repositories or only the ones you pick. **Undo** takes it back.
- **Decide about updates in one place.** **Updates**, in the **Library**, lists new versions and anything Loadout couldn't check. Loadout checks every day by default. In **Settings → Skill updates** you can check every 6 hours or only when you ask, and choose whether Loadout installs new versions by itself.
- **Keep your own edits.** Loadout never overwrites a copy you've edited, even when it installs new versions by itself. The copy is marked **Edited outside Loadout**. Select **Resolve…** beside it to go back to the Library version or keep the edits for good. Updating that Skill asks the same thing. **Update all** asks whether to leave out the Skills you've edited. If the files change after you answer, Loadout keeps them and asks again.
- **Keep checking in the background on Windows.** In **Settings → Windows**, choose whether to start silently at sign-in, minimise to the tray or close to the tray. Each switch starts off. Double-click the tray icon or launch Loadout again to reopen it where you left off. Right-click the icon to open **Library**, **Updates** or **Settings**, check for Skill updates or exit.
- **Choose your theme and size.** In **Settings → Appearance**, follow the system theme or select **Light** or **Dark**. Use **−** and **+** to change the size of the app or **Reset** to return to 100%. The percentage also updates when you use Ctrl with **−**, **+** or **0** (Command on macOS).

## Supported AI tools

In **Settings → AI tools**, turn on the switch next to an AI tool to let Loadout manage Skills in its **Skills Folder**. **Open folder** shows that folder in your file manager, even when the switch is off.

| AI tool            | Default Skills Folder                                        | Notes                                                                           |
| ------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Claude Code        | `~/.claude/skills`                                           | Respects `CLAUDE_CONFIG_DIR`                                                    |
| OpenAI Codex       | `~/.agents/skills`                                           | Also read by Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode |
| Cursor             | `~/.cursor/skills`                                           |                                                                                 |
| GitHub Copilot     | `~/.copilot/skills`                                          |                                                                                 |
| Gemini CLI         | `~/.gemini/skills`                                           | Respects `GEMINI_CLI_HOME`                                                      |
| Google Antigravity | `~/.gemini/config/skills`                                    |                                                                                 |
| Devin / Windsurf   | `%APPDATA%\devin\skills` (Windows), `~/.config/devin/skills` |                                                                                 |
| OpenCode           | `~/.config/opencode/skills`                                  | Respects `OPENCODE_CONFIG_DIR` and `XDG_CONFIG_HOME`                            |

### Choose which Skills an AI tool gets

Open an AI tool in **Library**. If it has no Skills yet, it asks which ones it should get. Nothing is chosen for you.

- **Every Skill** turns on everything in your Library.
- **Everything from some repositories** turns on all Skills from the repositories you tick.
- **Only the Skills I pick** leaves everything off until you turn it on.

This only covers the Skills you have now. When you add more, choose which AI tools get them on **Add Skills**. Nothing is ticked for you.

**Catch up with what's missing.** The page says how many of your Skills are on and off. Select **Off** to list just the missing ones. The button beside a repository turns on the rest of its Skills at once, and **Undo** takes that back. Select **On** to turn off many at once. These buttons only change the Skills in the list, so a search narrows them too.

If the AI tool already has its own Skill with the same name, Loadout leaves it alone and asks whether to keep or replace it.

### Stop managing an AI tool

Turn off its switch in **Settings → AI tools**. If Loadout put Skills there, choose whether to leave them in place or delete them. Copies you've edited, Skills added outside Loadout and your Library all stay either way.

If you leave the Skills in place, they keep working but Loadout stops updating them. It also stops checking them while the AI tool isn't installed or is **Paused** because two AI tools share a folder. Loadout remembers your choice and catches up when the AI tool is available again and the switch is on.

## Get started

[GitHub Releases](https://github.com/c-eg/loadout/releases) is the only official download channel. The **Windows x64** installer requires no terminal or developer tools. If no release is listed yet, you can [run Loadout from source](#run-from-source).

### Download and install on Windows x64

1. Under **Assets** on the latest release, download `Loadout-<version>-Windows-x64.exe`. The **Source code** archives are for developers.
2. Confirm the file came from [Loadout's releases](https://github.com/c-eg/loadout/releases) and [review the unsigned download warning](#check-the-download). Double-click the installer in File Explorer. Setup installs for your Windows account without administrator access.
3. Keep the suggested folder (`%LOCALAPPDATA%\Programs\loadout`) or use **Browse** to choose an empty folder you can write to. Reserve it for Loadout because uninstalling removes the installation folder. Select **Install**.
4. Leave **Run Loadout** checked and select **Finish** to open the app. To open it later, clear the checkbox and launch **Loadout** from **Start**. Select **Create a desktop shortcut** if you want one. **View release notes** opens this version's release on GitHub. Setup works offline. You can enable **Start Loadout with Windows** later in Settings.

#### Check the download

The installer is unsigned. Your browser may warn about the download. If [Microsoft Defender SmartScreen](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation) says **Windows protected your PC** because the app is unrecognized, select **More info**. Choose **Run anyway** only if you trust the download, it came from Loadout's GitHub Releases and the filename matches the release asset.

If **Run anyway** is unavailable, Windows reports a threat or you're unsure of the source, **stop**. Keep system protections enabled.

**Optional verification.** Download `Loadout-<version>-Windows-x64.exe.sha256` from the same release's **Assets** and open it in Notepad. Compare the first 64 characters with the SHA-256 checksum you calculate for the installer, ignoring letter case. **If they differ, don't run the installer.** A match confirms the file's contents against the published checksum, but can't verify the publisher's identity or guarantee the app is safe.

<details>
<summary>Calculate the checksum with Windows PowerShell</summary>

In File Explorer, open the folder containing the installer. Type `powershell` in the address bar and press **Enter**. Replace `0.1.0` with the downloaded version and run [Get-FileHash](https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/get-filehash).

```powershell
(Get-FileHash .\Loadout-0.1.0-Windows-x64.exe -Algorithm SHA256).Hash
```

</details>

### First launch

1. Tick the AI tools you want Loadout to manage. Loadout lists the ones it found on your computer and starts with none ticked.
2. Enter `owner/repo` or paste a GitHub link to a repository or a folder on its default branch. Select **Find Skills**.
3. Tick the Skills you want. Select the file count beside a Skill to see its files, and read any script warning. If several folders share a Skill's name, choose which one to use.
4. Under **Turn on in**, tick the AI tools that should get copies. Some AI tools can also use another one's copy. For example, Cursor reads Skills added for OpenAI Codex. Loadout says so when it applies.
5. If an AI tool already has its own Skill with that name, choose **Keep it** or **Replace it**. Replacing deletes everything in that folder for good. If anything in it changes before then, Loadout leaves it alone and asks again. It never replaces a folder that isn't a Skill. It explains why and skips that copy.
6. Read the line beside the button. It says where the Skills will be on, or which folders will be deleted for good if you chose to replace any. The button says how much it does, such as **Add 3 Skills**.

Select **Skip for now** to look around first. You can do the rest later from **Settings → AI tools** and **Add Skills**.

**Saving a Skill for later?** Leave every AI tool unticked. The Skill goes in your Library only, and you can turn it on from its page.

When Loadout starts managing an AI tool, Skills it didn't add appear in **Library** under **Added outside Loadout**. Loadout never changes them. The installed app [uses a separate profile](./docs/adr/0010-isolate-development-from-packaged-loadout.md), so it leaves copies from earlier source builds in place without importing them.

### Upgrade or uninstall on Windows

[Download and check the installer](#download-and-install-on-windows-x64). Check the action and versions above the folder picker. **Upgrade** installs a newer version, **Reinstall** restores the same version and **Replace** means setup can't tell which version is newer. **Downgrade** asks again because an older release might not understand newer settings or data. Press Enter to decline.

Keep the suggested folder or choose another empty, writable folder. Your Library, settings, sign-in and Skills stay in place. Setup remembers a standard desktop shortcut and updates it after a move. Clear the checkbox to remove it. If another shortcut uses the same name with a different destination or arguments, setup leaves it alone.

**Repair a missing app.** If Windows still lists Loadout but its executable is missing, choose **Repair**. If setup finds files in the old folder, use **Open folder** to inspect them. Back them up and move them somewhere safe, then select **Retry**. Choosing a different destination still requires the old folder to be empty or missing.

**Close Loadout safely.** Setup and uninstall ask before closing a running app. Select **Close Loadout and continue** to let ongoing Skill operations finish. If prompted, right-click the tray icon and choose **Exit Loadout** when available. Closing the window alone may leave Loadout running. After 30 seconds you can retry or cancel without replacing or removing the app.

**Uninstall.** In Windows **Settings → Apps → Installed apps**, find **Loadout** and select **… → Uninstall**. Leave **Also delete my Loadout data** clear to reuse your Library, settings and local GitHub sign-in when you reinstall. Removal clears the installer cache, startup entry, Start shortcut and matching standard desktop shortcut.

### Remove local data as well

**Back up Skills stored only in your Library first.** To permanently remove your default profile, check **Also delete my Loadout data** and confirm deletion. This removes `%APPDATA%\Loadout Desktop`, including Source details, tracking records, settings and local GitHub sign-in. Custom, development and earlier source-run profiles stay in place. You can [revoke authorization separately on GitHub](https://github.com/settings/apps/authorizations).

All Skills in AI tools stay in place, including copies you've edited. When you turn the switches back on in a new profile, those copies appear under **Added outside Loadout**. To delete them instead, turn off each AI tool in **Settings → AI tools** and choose to delete its Skills before you uninstall, while Loadout can still tell which ones it added. That leaves copies you've edited. To delete one of those too, first turn off its switch on the AI tool's page in **Library**.

If cleanup is incomplete, use **Open folder** to see what remains. Close programs using those files and select **Retry**. You don't need to uninstall again.

## GitHub access

For private repositories or a higher [GitHub API rate limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), go to **Settings → GitHub → Sign in with GitHub**. Select **Copy code and open GitHub**. Enter the one-time code only on [GitHub's device page](https://github.com/login/device). Check the app name and permissions before approving. Loadout closes the window once you're signed in.

If **Find Skills** can't see a private repository, check the owner and repository name. When signed out, select **Sign in to GitHub** right there. Loadout searches again once you're signed in.

- **Repository permissions.** The [GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) must be installed on the account or organization that owns each private repository, and you must have read access yourself. Grant access only to the repositories you need. Maintainers should enable Device Flow, keep **Contents** read-only, and leave other optional permissions disabled. The desktop client uses the public client ID in [src/core/sources/github-app.ts](./src/core/sources/github-app.ts) and needs no client secret or private key.
- **Staying signed in.** Loadout keeps your GitHub account across restarts and app upgrades. When your access token expires, Loadout [renews it through GitHub](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens) the next time it needs access. You may need to sign in once more after upgrading from a version that discarded refresh tokens. GitHub also requires a new sign-in if you revoke access or the refresh token expires after six months without renewal.
- **Token storage.** Loadout stores the account name, access and refresh tokens, and their expiry times in `github.enc` under Electron's user data folder, encrypted with [`safeStorage`](https://www.electronjs.org/docs/latest/api/safe-storage). Sign-in requires an available system keychain (on Linux, a supported keyring such as Secret Service or KWallet). OS encryption has platform-specific limits, particularly for other programs running as the same Windows user.
- **Signing out and revoking.** **Sign out** removes the saved account from your computer while keeping your Managed Skills and Source metadata on disk. To revoke authorization on GitHub, use [Authorized GitHub Apps](https://github.com/settings/apps/authorizations).

## "Wait, why copies instead of symlinks?"

AI tools vary in how they handle symlinks. Copies work without special permissions to create links, and you can turn on a Skill in another AI tool while offline.

Loadout copies Skills in one direction (`Source → Library → Skills Folders`). Edits in one Skills Folder stay local. To share a customized Skill across AI tools, fork or create your own GitHub repository and add it to Loadout.

## Documentation

- [Domain glossary](./GLOSSARY.md) — Skills, Sources, Library, AI Tools, and Drift
- [Architecture decision records](./docs/adr/) — Why Electron + Vue, HTTPS fetching, one-way copies, security boundaries, and native window chrome
- [Coding standards](./CODING_STANDARDS.md)
- [Testing seams](./docs/agents/testing.md)
- [Build and CI notes](./docs/agents/build-and-ci.md)
- [Screenshot capture](./docs/agents/screenshots.md)
- [AI tool paths and symlink research](./docs/research/provider-paths-and-symlinks.md)
- [`SKILL.md` format and AI tool extensions](./docs/research/skill-format-and-deviations.md)

## Development

### Run from source

Requires **Node.js 24** and **pnpm 10**.

```sh
git clone https://github.com/c-eg/loadout.git
cd loadout
pnpm install
pnpm dev
```

Source builds use [sandboxed Skills Folders](#development-profiles-and-skills-folders) by default. To install Skills where your AI tools can use them, opt in to real Skills Folders.

On Linux, the unpackaged Electron binary in `node_modules` also needs permission to create unprivileged user namespaces. See the [sandbox setup notes](./docs/agents/build-and-ci.md#automated-smoke).

### Commands

```sh
pnpm dev          # run the app with hot reload
pnpm build        # build the main, preload, and renderer bundles into out/
pnpm start        # preview the built app
pnpm check        # lint, format check, type-check, and Vitest tests
pnpm typecheck    # type-check main, preload, Core Engine, and renderer
pnpm test         # Core Engine, main process, and renderer tests (Vitest)
pnpm test:e2e     # build the app and run all unpackaged Electron tests
pnpm test:renderer # run layout checks in headless Chromium (see setup below)
pnpm package:dir  # build a runnable desktop application under dist/
pnpm package:win  # build the Windows x64 installer on Windows
pnpm package:linux # build the Linux x64 AppImage on Linux
```

For renderer tests, install Chromium once with `pnpm exec playwright install chromium --only-shell`. See [commit and PR checks](./docs/agents/build-and-ci.md#commit-and-pr-checks) for the shorter smoke suite.

Maintainers can [prepare a verified draft release](./docs/agents/build-and-ci.md#prepare-and-publish-a-release) or [build test downloads](./docs/agents/build-and-ci.md#verify-downloads-on-demand). See [local packaging and startup checks](./docs/agents/build-and-ci.md#packaged-desktop-checks) for launch paths, disposable profiles and the opt-in [Windows installer](./docs/agents/build-and-ci.md#windows-x64-installer) and [AppImage](./docs/agents/build-and-ci.md#linux-appimage) checks.

Development builds using `LOADOUT_GITHUB_API_URL` or `LOADOUT_GITHUB_RAW_URL` for fixtures run anonymously and ignore saved accounts. Packaged builds ignore these overrides.

### Development profiles and Skills Folders

`pnpm dev` and `pnpm start` share the **Loadout Development** profile, unless the checkout has [test data](#test-data). The installed app uses **Loadout Desktop**. Each starts with an empty Library, default settings and no GitHub account. Both leave the earlier `loadout` profile untouched. These folders live under Electron's application data directory (`%APPDATA%` on Windows, `~/Library/Application Support` on macOS and `$XDG_CONFIG_HOME` or `~/.config` on Linux).

Source builds detect your AI tools but put copies in `Loadout Development Targets` alongside the profiles, one Skills Folder per AI tool. Loadout pauses management if a sandbox folder overlaps a real Skills Folder or a link points outside the sandbox. In **Settings → AI tools**, select **Open folder** to see where an AI tool's copies went.

To test with real Skills Folders, set `LOADOUT_REAL_TARGETS=1` for that launch. You can substitute `pnpm start` to preview a build.

```sh
# macOS or Linux
LOADOUT_REAL_TARGETS=1 pnpm dev
```

```powershell
# Windows PowerShell
$env:LOADOUT_REAL_TARGETS = "1"
try { pnpm dev } finally { Remove-Item Env:LOADOUT_REAL_TARGETS }
```

**Opting in can change real files as soon as Loadout starts.** Both modes share the development Library. Each mode remembers which AI tools you chose and which copies it manages.

- If you update a Skill in the sandbox, Loadout can update Synced copies in the real Skills Folders it manages the next time you opt in. Edited copies stay as they are.
- If you remove a Skill from the development Library, copies in the other mode stay on disk and count as added outside Loadout.

Launch again without the variable to return to the sandbox. Packaged Loadout always uses real Skills Folders and ignores this variable. When you start managing an AI tool in a fresh profile, existing copies appear under **Added outside Loadout**.

### Test data

If a checkout has `.loadout-dev/repositories.json`, plain `pnpm dev` opens a copy of the profile, sandboxed Skills Folders and home folder in `.loadout-dev` instead. Every launch starts from the same data, and the copy is deleted when you stop it. The repositories in that file stand in for the ones on GitHub, so they work offline. Any other public repository comes from GitHub itself. It never uses an account, so private ones can't be added. Git ignores the folder. It can't contain links. To use the usual development profile, move the folder away, set `LOADOUT_REAL_TARGETS=1` or run `pnpm start`.

### Layout

| Path            | What lives there                                                                        |
| --------------- | --------------------------------------------------------------------------------------- |
| `src/core/`     | The **Core Engine**: framework-agnostic TypeScript with no Electron or Vue imports.     |
| `src/shared/`   | The typed IPC bridge contract shared by the main, preload, and renderer processes.      |
| `src/main/`     | Electron main process: window lifecycle and IPC handlers that call the Core Engine.     |
| `src/preload/`  | Exposes the typed bridge to the renderer as `window.loadout`.                           |
| `src/renderer/` | Vue 3 UI. Talks to the Core Engine only through the bridge.                             |
| `e2e/`          | Playwright smoke tests that boot the built app against a temporary user data directory. |
| `scripts/`      | Development launcher and the Electron screenshot capture tooling.                       |

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).
