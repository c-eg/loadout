# Distinguishing Gemini CLI vs. Google Antigravity on Disk

> **Research date:** 2026-12-12  
> **Scope:** Primary-source investigation of on-disk artifacts created/read by **Gemini CLI** (`google-gemini/gemini-cli`) and **Google Antigravity** (App, CLI, IDE, IDE extensions, and SDK) across Windows, macOS, and Linux, to eliminate false-positive Gemini CLI detection when only Antigravity is installed.  
> **Builds on:** [`agent-skills-spec-and-providers.md`](./agent-skills-spec-and-providers.md) (§3.2 #6 Gemini CLI and #7 Google Antigravity).  
> **Verification standard:** Every claim cites first-party open-source code in `google-gemini/gemini-cli` or official Google Antigravity documentation/install scripts at `antigravity.google`. Items not confirmed in primary sources are explicitly marked **Unverified**.

---

## Executive Summary

Both **Gemini CLI** and **Google Antigravity** store user-level state under **`~/.gemini/`** (`%USERPROFILE%\.gemini\` on Windows). Checking only whether `~/.gemini/` exists inevitably false-positives on Antigravity-only machines, because every local Antigravity surface (App, CLI, IDE, IDE extensions) creates subdirectories inside `~/.gemini/`.

Primary-source verification shows a clean structural separation **inside** `~/.gemini/`:

- **Gemini CLI** stores its configuration and runtime state directly at the root of `~/.gemini/` (or `$GEMINI_CLI_HOME/.gemini/`). On **every first substantive run** (interactive or headless, even before authentication finishes), `Storage.initialize()` unconditionally creates **`projects.json`**, **`tmp/<slug>/.project_root`**, and **`history/<slug>/.project_root`** ([`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L277-L304), [`projectRegistry.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/projectRegistry.ts#L163-L227), [`gemini.tsx`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/gemini.tsx#L796)). Older pre-`ProjectRegistry` releases still created `tmp/<sha256>/` and `history/<sha256>/` ([`storageMigration.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storageMigration.ts)).
- **Google Antigravity** namespaces its own state into dedicated subdirectories under `~/.gemini/` — **`config/`**, **`antigravity/`**, **`antigravity-cli/`**, **`antigravity-ide/`**, and **`bin/`** — and **never** creates `~/.gemini/projects.json`, `~/.gemini/tmp/`, `~/.gemini/history/`, `~/.gemini/settings.json`, `~/.gemini/installation_id`, or `~/.gemini/state.json`. (Antigravity CLI's own project cache lives at `~/.gemini/antigravity-cli/cache/projects.json`, and its settings live at `~/.gemini/antigravity-cli/settings.json`.)
- **Ambiguous entries that must NOT be used as Gemini CLI markers:** `~/.gemini/` itself, `~/.gemini/GEMINI.md`, and **`~/.gemini/skills/`** (which Antigravity CLI also reads as its "Shared" global skills folder).
- **Pre-first-run limitation:** Installing Gemini CLI via `npm`/`brew`/`port` writes nothing to `~/.gemini/` (no `postinstall` script), and `gemini --version`/`--help` exit before `Storage.initialize()`. Detecting a never-run Gemini CLI install requires checking for the `gemini` executable on `$PATH`.

---

## 1. Gemini CLI On-Disk Footprint (`google-gemini/gemini-cli`)

### 1.1 Base Directory Resolution

Gemini CLI resolves its global directory via `homedir()` in [`packages/core/src/utils/paths.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/paths.ts#L13-L29) and `Storage` in [`packages/core/src/config/storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L54-L111):

- **Config root (`Storage.getGlobalGeminiDir()`):**
  - Default: `<os.homedir()>/.gemini` (`~/.gemini` on macOS/Linux; `%USERPROFILE%\.gemini` on Windows).
  - Env override: If `GEMINI_CLI_HOME` is set, `<GEMINI_CLI_HOME>/.gemini`.
  - Fallback if `homedir()` is empty: `<os.tmpdir()>/.gemini`.
- **Runtime state root (`Storage.getGlobalRuntimeDir()`):**
  - Normally identical to `Storage.getGlobalGeminiDir()` (`~/.gemini`).
  - **macOS Seatbelt sandbox exception:** When `SANDBOX=sandbox-exec`, runtime state (`projects.json`, `tmp/`, `history/`, `installation_id`, `google_accounts.json`, `trustedFolders.json`, `policy_integrity.json`, `mcp-oauth-tokens.json`, `a2a-oauth-tokens.json`) is redirected to **`~/.cache/.gemini/`** because Seatbelt blocks writes to `~/.gemini/` ([`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L92-L108)).

### 1.2 Lifecycle Breakdown: Install vs. First Run vs. Optional

| Lifecycle Stage | Path under `~/.gemini/` (or `$GEMINI_CLI_HOME/.gemini/`) | Type | Creation Trigger & Primary Source |
| --- | --- | --- | --- |
| **Install only** *(before first run)* | *(none)* | — | [`packages/cli/package.json`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/package.json) defines `bin: { "gemini": "dist/index.js" }` with **no `postinstall` script**. Neither `npm install -g @google/gemini-cli`, `brew install gemini-cli`, `sudo port install gemini-cli`, nor `npx @google/gemini-cli` creates `~/.gemini/` ([`installation.mdx`](https://github.com/google-gemini/gemini-cli/blob/main/docs/get-started/installation.mdx)). Running `gemini --version` or `gemini --help` exits inside `parseArguments()` ([`packages/cli/src/config/config.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/config/config.ts)) before `Storage.initialize()`. |
| **Guaranteed on first substantive run** *(interactive or headless, pre-auth)* | `projects.json` | File | Unconditionally created by `await config.storage.initialize()` in [`gemini.tsx`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/gemini.tsx#L796) → [`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L277-L304) → `ProjectRegistry.getShortId()` ([`projectRegistry.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/projectRegistry.ts#L163-L227)). Maps normalized project roots to short slugs. |
| **Guaranteed on first substantive run** *(also created by older pre-`projects.json` releases)* | `tmp/` (`tmp/<slug>/.project_root`; legacy `tmp/<sha256>/`) | Dir | Unconditionally created by `ProjectRegistry.ensureOwnershipMarkers()` for `Storage.getGlobalTempDir()` ([`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L196-L201), [`projectRegistry.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/projectRegistry.ts#L372-L401)). Also holds `tmp/<slug>/{chats,logs,checkpoints,plans,tasks,tracker,memory,shell_history}` and `tmp/bin/`. Legacy SHA-256 dirs migrated by [`storageMigration.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storageMigration.ts). |
| **Guaranteed on first substantive run** *(also created by older pre-`projects.json` releases)* | `history/` (`history/<slug>/.project_root`; legacy `history/<sha256>/`) | Dir | Unconditionally created alongside `tmp/` by `ProjectRegistry.ensureOwnershipMarkers()` ([`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L294-L296)). |
| **Typical on first interactive / authenticated run** *(not guaranteed in all headless/env-var/no-telemetry runs)* | `settings.json` | File | Read on startup (`Storage.getGlobalSettingsPath()`); created only when a user setting is saved — e.g., selecting an auth method in [`AuthDialog.tsx`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/ui/auth/AuthDialog.tsx), editing `/settings`, or running in Cloud Shell / `GEMINI_CLI_USE_COMPUTE_ADC=true` ([`gemini.tsx`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/gemini.tsx#L614), [`settings.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/config/settings.ts#L89), [`docs/cli/settings.md`](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/settings.md)). Not created if running purely headless with `GEMINI_API_KEY`. |
| **Typical on first run** *(unless telemetry & Code Assist disabled)* | `installation_id` | File | UUID written lazily by `InstallationManager.getInstallationId()` ([`installationManager.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/installationManager.ts)) when `ClearcutLogger` logs a session event (enabled by default unless `privacy.usageStatisticsEnabled: false`; [`clearcut-logger.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/telemetry/clearcut-logger/clearcut-logger.ts)), OpenTelemetry attributes are built ([`telemetryAttributes.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/telemetry/telemetryAttributes.ts)), or Code Assist headers are constructed ([`contentGenerator.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/core/contentGenerator.ts)). |
| **Typical on interactive TUI run** | `state.json` (plus `.bak` / `.corrupt`) | File | Written by `PersistentState` ([`persistentState.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/utils/persistentState.ts)) for UI banners, tips counters, terminal setup prompts, and startup warning counts. |
| **Auth / Trust / Keychain** *(created on use)* | `google_accounts.json` | File | Written by `UserAccountManager.cacheGoogleAccount()` upon Google OAuth login ([`userAccountManager.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/userAccountManager.ts)). |
| **Auth / Trust / Keychain** *(created on use)* | `trustedFolders.json` | File | Written when trusting/untrusting a folder (`Storage.getTrustedFoldersPath()`; overridable via `GEMINI_CLI_TRUSTED_FOLDERS_PATH`; [`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L131-L136)). |
| **Auth / Trust / Keychain** *(created on use)* | `gemini-credentials.json` | File | AES-256-GCM encrypted fallback credential store written by `FileKeychain` when the OS keychain is unavailable or `GEMINI_FORCE_FILE_STORAGE=true` ([`fileKeychain.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/services/fileKeychain.ts), [`hybrid-token-storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/mcp/token-storage/hybrid-token-storage.ts)). |
| **Auth / Trust / Keychain** *(legacy)* | `oauth_creds.json` | File | Legacy plaintext OAuth token file (`OAUTH_FILE` in [`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L22)). Migrated into `HybridTokenStorage` and deleted on load by [`oauth-credential-storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/code_assist/oauth-credential-storage.ts). |
| **Optional / Feature-specific** | `extensions/` | Dir | User-installed Gemini CLI extensions (`ExtensionStorage.getUserExtensionsDir()`; [`extensions/storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/config/extensions/storage.ts)). |
| **Optional / Feature-specific** | `skills/`, `commands/`, `policies/` (`auto-saved.toml`), `agents/` | Dirs | User-global skills, custom commands, policies, and custom agents ([`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L138-L162)). |
| **Optional / Feature-specific** | `GEMINI.md`, `.env`, `keybindings.json` | Files | Global memory/context ([`memoryDiscovery.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/memoryDiscovery.ts)), global `.env` fallback ([`settings.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/config/settings.ts#L661)), and user keybindings ([`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L155)). |
| **Optional / Feature-specific** | `trusted_hooks.json`, `policy_integrity.json`, `extension_integrity.json`, `integrity.key`, `acknowledgments/agents.json`, `mcp-oauth-tokens.json`, `a2a-oauth-tokens.json`, `cli-browser-profile/browser-consent-acknowledged.txt`, `whisper_models/` | Files / Dirs | Feature-specific state ([`trustedHooks.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/hooks/trustedHooks.ts), [`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L70-L172), [`constants.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/constants.ts), [`integrity.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/extensions/integrity.ts), [`acknowledgedAgents.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/agents/acknowledgedAgents.ts), [`browserConsent.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/browserConsent.ts), [`whisperModelManager.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/voice/whisperModelManager.ts)). |

### 1.3 Non-`~/.gemini` Signals for Gemini CLI

- **System / Enterprise configuration directories** (`Storage.getSystemConfigDir()` in [`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L174-L194), [`settings.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/config/settings.ts#L128-L148), [`docs/cli/enterprise.md`](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/enterprise.md)):
  - **macOS:** `/Library/Application Support/GeminiCli/` (`settings.json`, `system-defaults.json`, `policies/`)
  - **Windows:** `C:\ProgramData\gemini-cli\` (`settings.json`, `system-defaults.json`, `policies/`)
  - **Linux:** `/etc/gemini-cli/` (`settings.json`, `system-defaults.json`, `policies/`)
  - *(Overridable via `GEMINI_CLI_SYSTEM_SETTINGS_PATH` and `GEMINI_CLI_SYSTEM_DEFAULTS_PATH`.)*
- **macOS Seatbelt sandbox runtime directory:** `~/.cache/.gemini/` (when run with `SANDBOX=sandbox-exec`; [`storage.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/storage.ts#L92-L108)).
- **Executable on `$PATH`:** `gemini` (`gemini.cmd` / `gemini.ps1` via npm on Windows; `gemini` symlink via npm, Homebrew, or MacPorts on macOS/Linux) ([`packages/cli/package.json`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/package.json), [`installation.mdx`](https://github.com/google-gemini/gemini-cli/blob/main/docs/get-started/installation.mdx)). Note: users invoking `npx @google/gemini-cli` have no global `gemini` binary on `$PATH`.
- **Transient IDE companion discovery dir:** `${os.tmpdir()}/gemini-ide-${uid}` (POSIX) or `${os.tmpdir()}\gemini\ide` (Windows) — transient runtime IPC only, not a persistent installation marker ([`paths.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/paths.ts#L44-L49)).

---

## 2. Google Antigravity On-Disk Footprint (`antigravity.google`)

### 2.1 Files & Subdirectories Under `~/.gemini/`

Antigravity documents `~/.gemini/` as the parent directory for both shared personal customizations and per-surface application data across Windows, macOS, and Linux. Official Antigravity docs do **not** document reading `$GEMINI_CLI_HOME` (whether any custom home-override environment variable is honored beyond standard `$HOME` / `%USERPROFILE%` is **Unverified**; one IDE-extension changelog entry mentions `<GEMINI_HOME>/config/mcp_config.json`, which is not documented in any settings or CLI reference).

| Path under `~/.gemini/` | Surface(s) | Contents & Purpose | Primary Source |
| --- | --- | --- | --- |
| **`config/`** | App, CLI, IDE, IDE extensions | Shared personal customizations across all local surfaces: `skills/<name>/SKILL.md`, `rules/*.md`, `plugins/<name>/`, `agents/<name>.md` (or `<name>/agent.md`), `sidecars/<id>/sidecar.json`, `projects/<project_id>.json`, legacy `global_workflows/` & `workflows/`, plus `config.json`, `mcp_config.json`, `hooks.json`, `skills.json`, `rules.json`, `plugins.json`, `agents.json`, `AGENTS.md`, `GEMINI.md`. | [Customization discovery](https://antigravity.google/docs/customization-discovery), [Skills](https://antigravity.google/docs/skills), [Rules](https://antigravity.google/docs/rules), [MCP](https://antigravity.google/docs/mcp), [Hooks](https://antigravity.google/docs/hooks), [Plugins](https://antigravity.google/docs/plugins), [Sidecars](https://antigravity.google/docs/sidecars), [Subagents](https://antigravity.google/docs/subagents), [CLI conversations](https://antigravity.google/docs/cli/conversations), [Workflows migration](https://antigravity.google/docs/migration/workflows-to-skills), [Authenticate](https://antigravity.google/docs/install) |
| **`antigravity/`** | **Antigravity App** (and legacy IDE) | App `<app_data_dir>`: `brain/<conversation-id>/` (artifacts & `.system_generated/logs/transcript.jsonl`), `mcp/<serverName>/<toolName>.json`, `mcp_oauth_tokens.json`, `sidecar_data/<sidecarId>/`, and legacy Antigravity IDE `skills/`. | [Agent settings](https://antigravity.google/docs/agent-settings), [Hooks](https://antigravity.google/docs/hooks), [MCP](https://antigravity.google/docs/mcp), [Sidecars](https://antigravity.google/docs/sidecars), [Skills](https://antigravity.google/docs/skills) |
| **`antigravity-cli/`** | **Antigravity CLI** (`agy`) & ACP IDE integrations (`agy acp`) | CLI `<app_data_dir>`: `settings.json` (and `settings.json.corrupted.<timestamp>`), `keybindings.json`, `skills/` (CLI-only global skills), `conversations/`, `conversations_precompact/`, `cache/projects.json`, `log/acp-*.log`, `mcp/<serverName>/`, `updater/` (`last_check.timestamp`, `update.lock`). | [CLI settings and tips](https://antigravity.google/docs/cli/using), [Settings](https://antigravity.google/docs/settings), [Hooks](https://antigravity.google/docs/hooks), [MCP](https://antigravity.google/docs/mcp), [CLI troubleshooting](https://antigravity.google/docs/cli/troubleshooting), [CLI conversations](https://antigravity.google/docs/cli/conversations), [ACP integration](https://antigravity.google/docs/ide/extensions/acp), [Changelog](https://antigravity.google/docs/changelog) |
| **`antigravity-ide/`** | **Standalone Antigravity IDE** | Standalone IDE `<app_data_dir>`: artifacts, knowledge items, and IDE configuration files. | [Settings](https://antigravity.google/docs/settings), [Hooks](https://antigravity.google/docs/hooks) |
| **`bin/`** | **Antigravity IDE extensions** (VS Code, etc.) | Auto-managed local `agy` backend binary downloaded by IDE extensions on first launch, plus `agy.version.json` and `.agy-install.lock`. | [VS Code extension](https://antigravity.google/docs/ide/extensions/vscode), [Changelog — IDE extensions](https://antigravity.google/docs/changelog) |
| **`GEMINI.md`**, **`AGENTS.md`** *(root files)* | App, CLI, IDE | Standalone global rule files (read-only by Antigravity unless user-created; shared with Gemini CLI for `GEMINI.md`). | [Rules](https://antigravity.google/docs/rules), [Customization discovery](https://antigravity.google/docs/customization-discovery), [Migrating from Gemini CLI](https://antigravity.google/docs/cli/gcli-migration) |
| **`skills/`** *(root dir)* | **Antigravity CLI only** | Read by Antigravity CLI as **"Shared"** global skills (highest precedence; **not** read by Antigravity App). | [Customization discovery](https://antigravity.google/docs/customization-discovery), [Skills](https://antigravity.google/docs/skills), [Migrating from Gemini CLI](https://antigravity.google/docs/cli/gcli-migration) |
| **`settings.json`**, **`extensions/`** *(read-only migration sources)* | Antigravity CLI migration only | **Never created** by Antigravity. Read only during first-launch Gemini CLI onboarding or explicit `agy plugin import gemini` to convert legacy Gemini CLI config/extensions into `~/.gemini/config/`. | [Migrating from Gemini CLI](https://antigravity.google/docs/cli/gcli-migration), [Plugins](https://antigravity.google/docs/plugins) |

- **Antigravity Python SDK (`google-antigravity`):** Does **not** automatically load `~/.gemini/config/mcp_config.json` or require `~/.gemini/` on disk; MCP servers and `skills_paths` are passed programmatically via `LocalAgentConfig` ([MCP](https://antigravity.google/docs/mcp), [SDK Tools and skills](https://antigravity.google/docs/sdk/tools)).

### 2.2 Non-`~/.gemini` Signals for Google Antigravity

| Surface | macOS | Linux | Windows | Primary Source |
| --- | --- | --- | --- | --- |
| **Antigravity CLI (`agy`) binary** | `~/.local/bin/agy` *(default; custom via `--dir`)*; staging `~/.cache/antigravity/staging` | `~/.local/bin/agy` *(default; custom via `--dir`)*; staging `~/.cache/antigravity/staging` | `%LOCALAPPDATA%\agy\bin\agy.exe` (`C:\Users\<user>\AppData\Local\agy\bin\agy.exe`); staging `%LOCALAPPDATA%\antigravity\staging` | [Get started](https://antigravity.google/docs/getting-started), [CLI troubleshooting](https://antigravity.google/docs/cli/troubleshooting), [`install.sh`](https://antigravity.google/cli/install.sh), [`install.ps1`](https://antigravity.google/cli/install.ps1), [`install.cmd`](https://antigravity.google/cli/install.cmd) |
| **Antigravity App bundle / install dir** | `/Applications/Antigravity.app` *(dragged from `Antigravity.dmg` into Applications)* | Portable `Antigravity.tar.gz` extracted anywhere (`./Antigravity`) — no fixed path | Installed via `Antigravity-x64.exe` / `Antigravity-arm64.exe` wizard; exact default install directory is **Unverified** | [Get started](https://antigravity.google/docs/getting-started) |
| **Antigravity App / IDE OS app-data dirs** (`~/Library/Application Support/...`, `%APPDATA%\...`, `~/.config/...`) | **Unverified** *(not documented in official docs)* | **Unverified** *(not documented in official docs)* | **Unverified** *(not documented in official docs)* | [Settings](https://antigravity.google/docs/settings), [Agent settings](https://antigravity.google/docs/agent-settings) |

> **Note on CLI installer side effect:** Both [`install.sh`](https://antigravity.google/cli/install.sh) and [`install.ps1`](https://antigravity.google/cli/install.ps1) invoke `agy install` at the end of installation. Which specific files `agy install` writes under `~/.gemini/antigravity-cli/` prior to the first interactive `agy` launch is **Unverified** from public docs (the binary itself is closed-source), though the binary at `~/.local/bin/agy` or `%LOCALAPPDATA%\agy\bin\agy.exe` is guaranteed to exist immediately after installation.

---

## 3. Artifact Ownership Matrix (Overlap vs. Exclusive)

| Path under `~/.gemini/` | Gemini CLI | Google Antigravity | Detection Verdict |
| --- | --- | --- | --- |
| `~/.gemini/` *(directory itself)* | Created on first run | Created on first run | **AMBIGUOUS — never use alone** |
| `~/.gemini/GEMINI.md` | Read (optional) | Read (optional) | **AMBIGUOUS — never use** |
| `~/.gemini/skills/` | Read/written (`gemini skills`) | Read by Antigravity CLI ("Shared") | **AMBIGUOUS — never use** |
| **`~/.gemini/projects.json`** | **Guaranteed on every first run** *(modern)* | Never created *(uses `antigravity-cli/cache/projects.json`)* | **Exclusive to Gemini CLI (Tier 1)** |
| **`~/.gemini/tmp/`** | **Guaranteed on every first run** *(modern & legacy)* | Never created | **Exclusive to Gemini CLI (Tier 1)** |
| **`~/.gemini/history/`** | **Guaranteed on every first run** *(modern & legacy)* | Never created | **Exclusive to Gemini CLI (Tier 1)** |
| **`~/.gemini/settings.json`** | Written when any user setting/auth type is saved | Read-only during migration; never created *(CLI uses `antigravity-cli/settings.json`; App/IDE use `config/config.json`)* | **Exclusive to Gemini CLI (Tier 2)** |
| **`~/.gemini/installation_id`** | Written lazily on telemetry / Code Assist | Never created | **Exclusive to Gemini CLI (Tier 2)** |
| **`~/.gemini/state.json`** | Written on interactive TUI run | Never created | **Exclusive to Gemini CLI (Tier 2)** |
| **`~/.gemini/google_accounts.json`** | Written on Google OAuth sign-in | Never created | **Exclusive to Gemini CLI (Tier 2)** |
| **`~/.gemini/trustedFolders.json`** | Written on folder trust prompt | Never created | **Exclusive to Gemini CLI (Tier 2)** |
| **`~/.gemini/oauth_creds.json`** / **`gemini-credentials.json`** | Legacy OAuth / file-keychain fallback | Never created | **Exclusive to Gemini CLI (Tier 2)** |
| **`~/.gemini/extensions/`** | User extensions dir | Read-only during `agy plugin import gemini`; never created | **Exclusive to Gemini CLI (Tier 2)** |
| **`~/.gemini/commands/`**, **`policies/`**, **`agents/`**, **`keybindings.json`**, **`trusted_hooks.json`**, **`policy_integrity.json`**, **`extension_integrity.json`**, **`acknowledgments/`**, **`cli-browser-profile/`**, **`whisper_models/`** | Optional Gemini CLI feature state | Never created *(Antigravity places agents/rules/hooks/plugins under `config/` and CLI keybindings under `antigravity-cli/keybindings.json`)* | **Exclusive to Gemini CLI (Tier 3)** |
| **`~/.gemini/antigravity/`** | Never created | Antigravity App `<app_data_dir>` (+ legacy IDE) | **Exclusive to Antigravity** |
| **`~/.gemini/antigravity-cli/`** | Never created | Antigravity CLI & `agy acp` `<app_data_dir>` | **Exclusive to Antigravity** |
| **`~/.gemini/antigravity-ide/`** | Never created | Standalone Antigravity IDE `<app_data_dir>` | **Exclusive to Antigravity** |
| **`~/.gemini/config/`** | Never created | Shared Antigravity customizations (App, CLI, IDE) | **Exclusive to Antigravity** |
| **`~/.gemini/bin/`** | Never created *(Gemini CLI uses `~/.gemini/tmp/bin/`)* | Antigravity IDE extensions' managed `agy` binary (`agy.version.json`) | **Exclusive to Antigravity** |
| `~/.gemini/AGENTS.md` | Not read by default | Read (optional global rules) | Antigravity-associated (weak; user-authored) |

---

## 4. Detection Recommendation for Loadout's Built-In Target Presets

In loadout's current target preset design ([`built-in-target-presets.ts`](../../src/core/targets/built-in-target-presets.ts), [`core-engine.ts`](../../src/core/core-engine.ts)), each preset returns `skillsDir` plus detection paths checked via `stat`. Currently, `gemini-cli` checks `toolConfigDirs: [<baseDir>]` (`~/.gemini`), which false-positives on Antigravity-only machines, while `antigravity` omits `~/.gemini/antigravity-ide` and `~/.gemini/bin`.

### 4.1 Recommended `gemini-cli` Preset Detection

Let `baseDir = env.GEMINI_CLI_HOME ? join(env.GEMINI_CLI_HOME, '.gemini') : home('.gemini')`.

- **Keep `skillsDir`:** `join(baseDir, 'skills')` (or `~/.agents/skills` if loadout ever shifts to the shared convention; note Gemini CLI reads both with `~/.agents/skills` taking precedence).
- **Replace `toolConfigDirs: [baseDir]` with Gemini CLI-exclusive markers inside `baseDir`:**
  - **Recommended (if loadout supports checking both files and directories — e.g., `anyPathExists` via `stat`):**
    1. **Guaranteed first-run markers (modern + legacy):**
       - `<baseDir>/projects.json` *(file)*
       - `<baseDir>/tmp` *(dir)*
       - `<baseDir>/history` *(dir)*
    2. **Config / auth / state markers (resilient if `tmp/` or `history/` were pruned, or if user pre-provisioned config):**
       - `<baseDir>/settings.json` *(file)*
       - `<baseDir>/installation_id` *(file)*
       - `<baseDir>/state.json` *(file)*
       - `<baseDir>/google_accounts.json` *(file)*
       - `<baseDir>/trustedFolders.json` *(file)*
       - `<baseDir>/oauth_creds.json` *(file)*
       - `<baseDir>/gemini-credentials.json` *(file)*
       - `<baseDir>/extensions` *(dir)*
    3. **Optional OS-level fallback markers:**
       - macOS Seatbelt sandbox cache: `home('.cache', '.gemini')` (on `darwin` only)
       - Enterprise system config dir: `/Library/Application Support/GeminiCli` (`darwin`), `C:\ProgramData\gemini-cli` (`win32`), `/etc/gemini-cli` (`linux`)
  - **Minimal directory-only option (if loadout strictly preserves `anyDirectoryExists` without file checks):**
    - `[join(baseDir, 'tmp'), join(baseDir, 'history'), join(baseDir, 'extensions')]` (plus `home('.cache', '.gemini')` on `darwin`).
    - Because `Storage.initialize()` unconditionally creates both `tmp/` and `history/` on every first substantive run across both modern and legacy Gemini CLI versions, this directory-only list already achieves **zero false positives** on Antigravity-only machines while catching virtually all real Gemini CLI users. Supporting file markers (`projects.json`, `settings.json`, `installation_id`, `state.json`, `google_accounts.json`, `trustedFolders.json`) is still strictly better for users who manually clear `tmp/`/`history/` or pre-configure `settings.json`.
- **Do NOT include** `<baseDir>` itself, `<baseDir>/skills`, or `<baseDir>/GEMINI.md` in the detection list.

### 4.2 Recommended `antigravity` Preset Detection

- **Keep `skillsDir`:** `home('.gemini', 'config', 'skills')` (the only global skills path shared by Antigravity App, CLI, and IDE).
- **Expand `toolConfigDirs` to cover all five documented Antigravity namespaces under `~/.gemini/`:**
  - `home('.gemini', 'config')`
  - `home('.gemini', 'antigravity')`
  - `home('.gemini', 'antigravity-cli')`
  - `home('.gemini', 'antigravity-ide')` *(currently missing — required for standalone Antigravity IDE users)*
  - `home('.gemini', 'bin')` *(currently missing — catches VS Code / IDE-extension-only users before they create `~/.gemini/config`)*
- **Optional pre-first-run OS signals (if loadout adds binary/app detection):**
  - macOS: `/Applications/Antigravity.app`, `home('.local', 'bin', 'agy')`
  - Linux: `home('.local', 'bin', 'agy')`
  - Windows: `join(env.LOCALAPPDATA ?? home('AppData', 'Local'), 'agy', 'bin', 'agy.exe')`

### 4.3 Unavoidable Edge Cases & Trade-Offs

1. **Fresh Gemini CLI install before first run:** Because `npm install -g @google/gemini-cli`, `brew install gemini-cli`, and `port install gemini-cli` write nothing to `~/.gemini/`, filesystem-only detection under `~/.gemini/` cannot detect Gemini CLI until the user runs `gemini` once (beyond `--version`/`--help`). If detecting never-run installs is desired, loadout would need an optional `$PATH` lookup for the `gemini` executable (noting that `npx @google/gemini-cli` has no global binary and `$PATH` lookups do not distinguish between active installs and stale shims).
2. **Fresh Antigravity App / IDE install before first launch:** Downloading and installing the desktop App or standalone IDE creates nothing under `~/.gemini/` until first launch (on macOS `/Applications/Antigravity.app` can be checked, whereas Linux `.tar.gz` and Windows `.exe` install paths are not fixed/verified in official docs).
3. **Co-installed or migrated users:** Users who previously ran Gemini CLI and later migrated to Antigravity CLI (`agy plugin import gemini` or first-launch onboarding) retain Gemini CLI's `~/.gemini/settings.json`, `projects.json`, `tmp/`, `history/`, and `extensions/`. Both presets will detect as present — which is accurate on disk, since Antigravity migration copies/converts rather than deleting Gemini CLI state.
4. **Uninstalled tools with leftover dotfiles:** Neither Gemini CLI (`npm uninstall -g @google/gemini-cli`) nor Antigravity removes `~/.gemini/...` upon uninstall, so config-marker detection reflects "installed or previously run" unless cross-checked against executables.
5. **Custom `$GEMINI_CLI_HOME`:** When `GEMINI_CLI_HOME` is set, Gemini CLI moves its entire `.gemini` directory to `$GEMINI_CLI_HOME/.gemini`, fully isolating it from Antigravity's `~/.gemini/`. Loadout already respects `env.GEMINI_CLI_HOME` in its `gemini-cli` preset.
6. **macOS Seatbelt-only Gemini CLI usage:** If a user ran Gemini CLI exclusively under `SANDBOX=sandbox-exec` without ever running unsandboxed or saving `settings.json`, runtime markers (`projects.json`, `tmp/`, `history/`) exist only in `~/.cache/.gemini/`, not `~/.gemini/`. Including `home('.cache', '.gemini')` on `darwin` handles this case cleanly.
