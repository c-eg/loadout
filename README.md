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
    <img src="./.github/readme/hero-light.png" width="100%" alt="Loadout Library with four Managed Skills, an available update on code-review, and pr-writer expanded to show it active in Claude Code and OpenAI Codex but not Cursor" />
  </picture>
</p>

Loadout installs AI **Skills** from GitHub repositories into the folders each **AI Tool** reads them from, tracks installed versions in a central **Library**, and keeps every tool up to date.

It works with Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini CLI, Google Antigravity, Devin / Windsurf, and OpenCode. If a supported AI tool is installed on your computer, Loadout detects it automatically.

## What you get

- **No Git or terminal required.** Loadout fetches Skills from GitHub directly over HTTPS. Paste a repository or subfolder URL, inspect the files, and install.
- **One Library, every AI tool.** Keep a canonical local **Library** and toggle each **Skill** per **Target**. Loadout writes copies without requiring symlinks or administrator access.
- **Drift-safe by default.** Edited a Skill copy inside an AI tool? Loadout detects **Modified** and **Missing** copies and never silently overwrites or deletes your local changes.
- **Skill updates on your terms.** Check for Skill updates manually, every 6 hours, or daily. Review the GitHub diff before applying, or opt in to automatic updates for unmodified copies.
- **Built-in guardrails.** Flags bundled scripts before you install, surfaces **Unmanaged Skills** already in your folders, and pauses **Targets** automatically if an environment variable or folder link causes two tools to overlap.
- **Public by default, private when you want it.** Public GitHub repositories work without an account. Sign in with GitHub when you need private repositories or higher API rate limits, with short-lived tokens encrypted in your OS keychain.
- **At home on your desktop.** Follows your system's light or dark theme, or pick one in **Settings**, with a unified top bar and native window controls.
- **Open.** Source code is MIT licensed and built around a framework-agnostic TypeScript Core Engine.

## Supported AI tools

Loadout auto-detects these **Built-in Targets** and manages their **Skills Folders**:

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

## Get started

**No release has been published yet.** [GitHub Releases](https://github.com/c-eg/loadout/releases) is the only official download channel. The planned **Windows x64** installer requires no terminal or developer tools.

### Download and install on Windows x64

1. Under **Assets** on the latest release, download `Loadout-<version>-Windows-x64.exe`. The **Source code** archives are for developers.
2. Confirm the file came from [Loadout's releases](https://github.com/c-eg/loadout/releases) and [review the unsigned download warning](#check-the-download). Double-click the installer in File Explorer. Setup installs for your Windows account without administrator access.
3. Keep the suggested folder (`%LOCALAPPDATA%\Programs\loadout`) or use **Browse** to choose an empty folder you can write to. Reserve it for Loadout because uninstalling removes the installation folder. Select **Install** and finish setup.
4. Open **Start**, search for **Loadout** and launch it. Setup adds no desktop shortcut and Loadout doesn't start at sign-in.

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

Loadout opens an empty **Library**. To use a Skill in an AI Tool right away, select **Choose Targets**, enable the Targets you want, then return to **Library**. With a Target enabled, select **Add your first Skill**. To save a Skill for later without enabling a Target, select **Add to Library**.

Existing copies in enabled Targets appear under **Unmanaged Skills**. The installed app [uses a separate profile](./docs/adr/0010-isolate-development-from-packaged-loadout.md), so even Skills installed by an earlier source build stay in place without being imported or tracked.

1. Paste a GitHub repository or folder link and select **Find Skill**. Public repositories work without signing in.
2. If a list appears, select the Skill you want. Review its files and choose which Targets should receive a copy.
3. Select **Install Skill**. With no Targets selected, choose **Add to Library** to save the Skill in Loadout alone.

### Upgrade or uninstall on Windows

- **Upgrade manually.** Quit Loadout, [download and check the newer installer](#download-and-install-on-windows-x64) and run it. Setup offers your current folder. Keep it or choose a new empty folder, then launch Loadout from **Start**.
- **Uninstall.** Quit Loadout. In Windows **Settings → Apps → Installed apps**, find **Loadout**, select **… → Uninstall** and follow the prompts. This removes the app and its Start shortcut.

Both actions preserve your Library, Source details, settings, enabled Targets and all Skills in their folders, including **Modified** and **Unmanaged** copies. Reinstalling under the same Windows account reuses your profile.

### Remove local data as well

Start **before uninstalling**. Back up anything you want to keep, especially Skills stored only in the Library.

1. If signed in, open Loadout's **Settings → GitHub → Sign out**. This clears the saved account on this computer. You can also [revoke access on GitHub](https://github.com/settings/apps/authorizations).
2. **Optional** — To clean up copies while Loadout still tracks them, open **Targets**. Choose **… → Remove all Managed Skills** and confirm for each Target you want to clean up. This option appears on enabled Targets with Managed Skills. It removes only **Synced** copies (those that still match what Loadout placed there). **Modified** and **Unmanaged** Skills stay in place. Skip this step to keep every copy.
3. [Uninstall Loadout](#upgrade-or-uninstall-on-windows). In File Explorer's address bar, enter `%APPDATA%` and delete only the **Loadout Desktop** folder. This deletes your Library, settings and tracking records. In `%LOCALAPPDATA%`, you can also delete the **loadout-updater** installer cache if present.

Deleting the profile leaves all remaining Target files in place. After reinstalling, those Skills appear as **Unmanaged** when you enable their Targets. **Never delete an entire Skills Folder** to remove Loadout.

## GitHub access

Public repositories work without an account. For private repositories and a higher [GitHub API rate limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), open **Settings → Sign in with GitHub**. Copy the one-time code, open [GitHub's device page](https://github.com/login/device), and confirm the app name and permissions. Keep Settings open until you see your username.

- **Repository permissions.** The [GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) must be installed on the account or organization that owns each private repository, and you must have read access yourself. Grant access only to the repositories you need. Maintainers should enable Device Flow, keep **Contents** read-only, and leave other optional permissions disabled. The desktop client uses the public client ID in [src/core/sources/github-app.ts](./src/core/sources/github-app.ts) and needs no client secret or private key.
- **Token storage.** Loadout stores the account name, access token, and expiry in `github.enc` under Electron's user data folder, encrypted with [`safeStorage`](https://www.electronjs.org/docs/latest/api/safe-storage). Sign-in requires an available system keychain (on Linux, a supported keyring such as Secret Service or KWallet). OS encryption has platform-specific limits, particularly for other programs running as the same Windows user.
- **Signing out and revoking.** **Sign out** removes the saved account from your computer while keeping your Managed Skills and Source metadata on disk. To revoke authorization on GitHub, use [Authorized GitHub Apps](https://github.com/settings/apps/authorizations). Loadout discards refresh tokens and prompts you to sign in again when access expires or is revoked.

## "Wait, why copies instead of symlinks?"

Because symlinks break in subtle ways across operating systems and AI tools. On Windows, creating NTFS symlinks requires Administrator elevation or Developer Mode, and several AI tools do not document or guarantee symlink traversal inside their skills folders. Requiring local `git` and SSH keys also turns installing a plain folder of Markdown into a developer setup chore.

Loadout maintains a single canonical **Library** and copies Skills strictly one way (`Source → Library → Targets`). Enabling a Skill in a new tool works offline, local edits are caught as **Drift** before anything is overwritten, and fetching happens over plain HTTPS. If you want to customize a Skill and keep it synced across tools, fork or create your own GitHub repository and track it in Loadout.

## Documentation

- [Domain glossary](./GLOSSARY.md) — Skills, Sources, Library, Targets, and Drift
- [Architecture decision records](./docs/adr/) — Why Electron + Vue, HTTPS fetching, one-way copies, security boundaries, and native window chrome
- [Coding standards](./CODING_STANDARDS.md)
- [Testing seams](./docs/agents/testing.md)
- [Build and CI notes](./docs/agents/build-and-ci.md)
- [Screenshot capture](./docs/agents/screenshots.md)
- [AI tool paths and symlink research](./docs/research/provider-paths-and-symlinks.md)
- [`SKILL.md` format and tool extensions](./docs/research/skill-format-and-deviations.md)

## Development

### Run from source

Requires **Node.js 24** and **pnpm 10**.

```sh
git clone https://github.com/c-eg/loadout.git
cd loadout
pnpm install
pnpm dev
```

Source builds use [sandboxed Skills Folders](#development-profiles-and-targets) by default. To install Skills where your AI tools can use them, opt in to real Targets.

On Linux, the unpackaged Electron binary in `node_modules` also needs permission to create unprivileged user namespaces. See the [sandbox setup notes](./docs/agents/build-and-ci.md#automated-smoke).

### Commands

```sh
pnpm dev          # run the app with hot reload
pnpm build        # build the main, preload, and renderer bundles into out/
pnpm start        # preview the built app
pnpm check        # lint, format check, type-check, and Vitest tests
pnpm typecheck    # type-check main, preload, Core Engine, and renderer
pnpm test         # Core Engine, main process, and renderer tests (Vitest)
pnpm test:e2e     # build the app and run the Electron smoke tests (Playwright)
pnpm package:dir  # build a runnable desktop application under dist/
pnpm package:linux # build the Linux x64 AppImage on Linux
```

Maintainers can [build and verify downloads in GitHub Actions](./docs/agents/build-and-ci.md#verify-downloads-on-demand) without a tag or release. See [local packaging and startup checks](./docs/agents/build-and-ci.md#packaged-desktop-checks) for launch paths, disposable profiles and the opt-in [AppImage checks](./docs/agents/build-and-ci.md#linux-appimage).

Development builds using `LOADOUT_GITHUB_API_URL` or `LOADOUT_GITHUB_RAW_URL` for fixtures run anonymously and ignore saved accounts. Packaged builds ignore these overrides.

### Development profiles and Targets

`pnpm dev` and `pnpm start` share the **Loadout Development** profile. The installed app uses **Loadout Desktop**. Each starts with an empty Library, default settings and no GitHub account. Both leave the earlier `loadout` profile untouched. These folders live under Electron's application data directory (`%APPDATA%` on Windows, `~/Library/Application Support` on macOS and `$XDG_CONFIG_HOME` or `~/.config` on Linux).

Source builds detect your AI tools but put copies in **Loadout Development Targets** alongside the profiles, one Skills Folder per Target. Loadout pauses a sandbox Target if its folder overlaps a real Skills Folder or a link points outside the sandbox. Check **Targets** to see the exact paths.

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

**Opting in can change real files as soon as Loadout starts.** Both modes share the development Library. Each mode remembers its own enabled Targets and which copies it manages.

- If you update a Skill in the sandbox, Synced copies in enabled real Targets can catch up automatically the next time you opt in. Modified copies keep your edits.
- If you remove a Skill from the development Library, copies in the other mode stay on disk and become Unmanaged Skills.

Launch again without the variable to return to the sandbox. Packaged Loadout always uses real Targets and ignores this variable. When you enable a Target in a fresh profile, existing copies appear as Unmanaged Skills.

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
