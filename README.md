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
    <img src="./.github/readme/hero-light.png" width="100%" alt="Loadout Library with Skills grouped by repository. In the expanded acme/dev-tools group, code-review has an update and pr-writer is active in Claude Code and OpenAI Codex." />
  </picture>
</p>

Install a **Skill** from GitHub once, then choose which [AI tools](#supported-ai-tools) get a copy. Loadout tracks each Skill's version and repository in your local **Library** so you can update it across AI tools without losing local edits.

## What you get

- **Install one Skill or several.** Paste a GitHub link, review the file list and any script warnings, then choose what to install. Public repositories work without Git, a terminal or a GitHub account.
- **Find a Skill across AI tools.** Search by name, description or GitHub repository. Open **All AI tools** and choose an AI tool to see which Skills are active in it.
- **Set up another AI tool in one step.** In **AI Tools**, select **Choose Skills** to give an AI tool every Skill in your Library, everything from some repositories or only the ones you pick. Loadout remembers your answer the next time you add Skills.
- **Review updates.** Loadout checks daily by default. Expand a Skill with an update to review the changes on GitHub when available. In **Settings → Skill updates**, choose **Manual**, **Every 6 hours** or **Daily**. Turn on **Auto-apply updates** to install updates automatically.
- **Keep checking in the background on Windows.** In **Settings → General**, choose whether to start silently at sign-in, minimise to the tray or close to the tray. Each switch starts off. Double-click the tray icon or launch Loadout again to reopen it where you left off. Right-click the icon to open **Library**, **AI Tools** or **Settings**, check for Skill updates or exit.
- **Protect local edits.** The **Needs attention** filter shows **Modified** and **Missing** copies. Automatic updates skip Modified copies. You can keep your edits or restore the Library version.
- **Choose your theme.** Follow the system theme or select **Light** or **Dark** in **Settings → Appearance**.
- **Adjust zoom.** In **Settings → Appearance**, use **−** and **+** to change the size of the app or **Reset** to return to 100%. The percentage also updates when you use Ctrl with **−**, **+** or **0** (Command on macOS).

## Supported AI tools

In **AI Tools**, turn on the switch next to an AI tool to let Loadout manage Skills in its **Skills Folder**. Select the path to open the folder in your file manager, even when the switch is off. If a path is shortened, select **Full path** to see exactly where copies go.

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

Once your Library has a Skill, select **Choose Skills** beside an AI tool that's turned on. Nothing is chosen for you the first time.

- **Every Skill** turns on everything in your Library.
- **Everything from some repositories** turns on all Skills from the repositories you check.
- **Only the Skills I pick** leaves everything as it is. Turn on each Skill in your Library.

When you add Skills later, Loadout selects the AI tools whose answer covers that repository. Deselect one to leave it out that time. Changing your answer never turns a Skill off.

If the AI tool already has its own Skill with the same name, Loadout leaves it alone and asks whether to replace it.

**See what an AI tool is missing.** The count in **AI Tools**, such as **50 of 60 Managed Skills**, shows when an AI tool is behind on the Skills it should get. Until you choose, it's compared with your whole Library. In **Library**, choose the AI tool from **All AI tools** and select **Not active**. Use the button beside a repository to turn on the Skills listed under it.

### Stop managing an AI tool

Turn off the switch to stop managing Skills for that AI tool. If it has Managed Skills, choose **Keep all files** or **Delete unchanged copies**. Both options preserve your Library, local edits and Unmanaged Skills.

The Library marks retained copies **not checked** while the switch is off, the AI tool is undetected or Loadout has paused management because folders overlap. Loadout remembers your choice and resumes checking when the AI tool is available again and the switch is on.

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

1. In the empty **Library**, select **Choose AI Tools**. Under **Detected on this computer**, turn on a switch to start managing Skills for that AI tool. Return to **Library** and select **Add your first Skill**.
2. Enter `owner/repo` or paste a GitHub link to a repository or a folder on its default branch. Select **Find Skill**.
3. On **Select**, choose which AI tools get copies. An AI tool starts selected unless you've [chosen its Skills](#choose-which-skills-an-ai-tool-gets) and that answer leaves this repository out. Other AI tools can see Skills in a shared folder even if you leave them unselected. For example, Cursor can read Skills installed for OpenAI Codex.
4. Check the file lists and any script warnings. If Loadout finds several Skills, select the ones you want. If folders share a Skill name, choose one folder or skip that Skill.
5. Select **Review folders** or **Review installation**. For each AI tool with matching folders, check only the folders you want to replace. Unchecked folders keep their files. Loadout never replaces a folder that isn’t a Skill. It explains why and skips that copy. Each selected Skill still goes into your Library and can be copied to other AI tools. **Back** keeps your choices until you change a Skill, its source folder or an AI tool. Any such change clears all replacement choices.
6. Check the summary. **Install and replace** shows how many folders Loadout will overwrite across all AI tools. Each checked folder is replaced in full, so any local edits and extra files are permanently lost. Otherwise, select **Install** with the number of selected Skills, or **Add to Library** if no copies will be installed.
7. In **Library**, expand a Skill. Use the switches under **Active in** to turn it on or off for each AI tool.

**Saving a Skill for later?** Leave all AI tools unselected, then choose **Review installation** and **Add to Library**. If no AI tools are enabled yet, you can select **Choose AI Tools**, turn on a switch and return to **Library**. Your selection stays open so you can choose the newly enabled AI tool.

When Loadout starts managing Skills for an AI tool, existing Skills it didn’t install appear under **Unmanaged Skills**. The installed app [uses a separate profile](./docs/adr/0010-isolate-development-from-packaged-loadout.md), so it leaves copies from earlier source builds in place without importing them.

### Upgrade or uninstall on Windows

[Download and check the installer](#download-and-install-on-windows-x64). Check the action and versions above the folder picker. **Upgrade** installs a newer version, **Reinstall** restores the same version and **Replace** means setup can't tell which version is newer. **Downgrade** asks again because an older release might not understand newer settings or data. Press Enter to decline.

Keep the suggested folder or choose another empty, writable folder. Your Library, settings, sign-in and Skills stay in place. Setup remembers a standard desktop shortcut and updates it after a move. Clear the checkbox to remove it. If another shortcut uses the same name with a different destination or arguments, setup leaves it alone.

**Repair a missing app.** If Windows still lists Loadout but its executable is missing, choose **Repair**. If setup finds files in the old folder, use **Open folder** to inspect them. Back them up and move them somewhere safe, then select **Retry**. Choosing a different destination still requires the old folder to be empty or missing.

**Close Loadout safely.** Setup and uninstall ask before closing a running app. Select **Close Loadout and continue** to let ongoing Skill operations finish. If prompted, right-click the tray icon and choose **Exit Loadout** when available. Closing the window alone may leave Loadout running. After 30 seconds you can retry or cancel without replacing or removing the app.

**Uninstall.** In Windows **Settings → Apps → Installed apps**, find **Loadout** and select **… → Uninstall**. Leave **Also delete my Loadout data** clear to reuse your Library, settings and local GitHub sign-in when you reinstall. Removal clears the installer cache, startup entry, Start shortcut and matching standard desktop shortcut.

### Remove local data as well

**Back up Skills stored only in your Library first.** To permanently remove your default profile, check **Also delete my Loadout data** and confirm deletion. This removes `%APPDATA%\Loadout Desktop`, including Source details, tracking records, settings and local GitHub sign-in. Custom, development and earlier source-run profiles stay in place. You can [revoke authorization separately on GitHub](https://github.com/settings/apps/authorizations).

All Skills in AI tools stay in place, including modified copies. When you turn the switches back on in a new profile, those copies appear as **Unmanaged Skills**. To remove synced copies, use **AI Tools → … → Remove all Managed Skills** before uninstalling while Loadout can still track them.

If cleanup is incomplete, use **Open folder** to see what remains. Close programs using those files and select **Retry**. You don't need to uninstall again.

## GitHub access

For private repositories or a higher [GitHub API rate limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), go to **Settings → GitHub → Sign in with GitHub**. Select **Copy code**, then **Open GitHub in browser**. Enter the one-time code only on [GitHub's device page](https://github.com/login/device). Check the app name and permissions before approving. Keep Settings open until you see your username.

If **Find Skill** can't find a private repository, check the owner and repository name. When signed out, select **sign in through Settings**. After approval, select **Return to Library** and try **Find Skill** again. Loadout keeps the link you entered.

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

`pnpm dev` and `pnpm start` share the **Loadout Development** profile. The installed app uses **Loadout Desktop**. Each starts with an empty Library, default settings and no GitHub account. Both leave the earlier `loadout` profile untouched. These folders live under Electron's application data directory (`%APPDATA%` on Windows, `~/Library/Application Support` on macOS and `$XDG_CONFIG_HOME` or `~/.config` on Linux).

Source builds detect your AI tools but put copies in `Loadout Development Targets` alongside the profiles, one Skills Folder per AI tool. Loadout pauses management if a sandbox folder overlaps a real Skills Folder or a link points outside the sandbox. Check **AI Tools** to see the exact paths.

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

- If you update a Skill in the sandbox, Loadout can update Synced copies in the real Skills Folders it manages the next time you opt in. Modified copies keep your edits.
- If you remove a Skill from the development Library, copies in the other mode stay on disk and become Unmanaged Skills.

Launch again without the variable to return to the sandbox. Packaged Loadout always uses real Skills Folders and ignores this variable. When you start managing Skills for an AI tool in a fresh profile, existing copies appear as Unmanaged Skills.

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
