# Agent Skills Specification & Provider Discovery Reference

> **Research date:** 2026-12-12  
> **Scope:** Primary-source verification of the Agent Skills (`SKILL.md`) specification, provider deviations (including non-technical surfaces), OS-specific global/project skill directories across major AI tools, and symlink/filesystem caveats.  
> **Verification standard:** Every claim cites an official specification, first-party documentation page, or first-party open-source repository file. Items not confirmed in primary sources are explicitly marked **Unverified**.

---

## 1. Agent Skills Specification (`SKILL.md`)

The open Agent Skills format is defined at [agentskills.io/specification](https://agentskills.io/specification) (canonical source: [`agentskills/agentskills/docs/specification.mdx`](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx)) with a companion client-implementation guide ([`docs/client-implementation/adding-skills-support.mdx`](https://github.com/agentskills/agentskills/blob/main/docs/client-implementation/adding-skills-support.mdx)) and Python reference validator ([`skills-ref/src/skills_ref/validator.py`](https://github.com/agentskills/agentskills/blob/main/skills-ref/src/skills_ref/validator.py)).

### 1.1 Directory Layout

A skill is a directory containing, at minimum, a file named **`SKILL.md`** (exact uppercase filename). Additional files and directories are optional; three conventional subdirectories are recommended by the specification ([specification.mdx](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx)):

```text
<skill-name>/
├── SKILL.md          # Required: YAML frontmatter + Markdown instructions
├── scripts/          # Optional: executable code (e.g., Python, Bash, JS)
├── references/       # Optional: additional documentation loaded on demand
├── assets/           # Optional: static resources (templates, images, schemas, data)
└── ...               # Optional: any additional files or directories
```

**Progressive disclosure & structural recommendations** ([specification.mdx](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx), [adding-skills-support.mdx](https://github.com/agentskills/agentskills/blob/main/docs/client-implementation/adding-skills-support.mdx)):

| Tier | Content loaded | When | Recommended budget |
| --- | --- | --- | --- |
| 1. Metadata / Catalog | `name` and `description` | Session start | ~50–100 tokens per skill |
| 2. Instructions | Full `SKILL.md` body | Skill activation | < 5,000 tokens; keep `SKILL.md` under 500 lines |
| 3. Resources | Files under `scripts/`, `references/`, `assets/`, etc. | On demand when referenced | Varies; keep references one level deep from `SKILL.md` using relative paths from the skill root |

### 1.2 YAML Frontmatter Fields & Constraints

`SKILL.md` must begin with YAML frontmatter delimited by `---`, followed by Markdown instructions ([specification.mdx](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx)):

| Field | Required | Type | Constraints |
| --- | --- | --- | --- |
| `name` | **Yes** | String | 1–64 characters. Unicode lowercase alphanumeric characters (`a-z`, `0-9`, plus i18n lowercase Unicode letters per `skills-ref`) and hyphens (`-`) only. Must not start or end with `-`. Must not contain consecutive hyphens (`--`). **Must match the parent directory name.** |
| `description` | **Yes** | String | 1–1,024 characters, non-empty. Must describe both what the skill does and when to use it. |
| `license` | No | String | License name (e.g., `Apache-2.0`) or reference to a bundled license file. |
| `compatibility` | No | String | 1–500 characters if provided. Environment prerequisites (target product, system packages, network access). |
| `metadata` | No | Map (`string -> string`) | Arbitrary key-value mapping for additional client/custom properties. |
| `allowed-tools` | No | String *(Experimental)* | Space-separated string of pre-approved tools (e.g., `Bash(git:*) Bash(jq:*) Read`). Support varies by client. |

**Critical strictness boundary in the reference validator vs. client implementations:**
- The official reference validator [`skills-ref/src/skills_ref/validator.py`](https://github.com/agentskills/agentskills/blob/main/skills-ref/src/skills_ref/validator.py) normalizes `name` and directory names with Unicode **NFKC**, enforces `c.isalnum() or c == "-"`, and **strictly rejects any frontmatter key outside the six spec fields** (`ALLOWED_FIELDS = {"name", "description", "license", "allowed-tools", "metadata", "compatibility"}`).
- Conversely, [`adding-skills-support.mdx`](https://github.com/agentskills/agentskills/blob/main/docs/client-implementation/adding-skills-support.mdx) advises clients to validate **leniently** at runtime (warn-and-load on name/directory mismatch or length > 64; skip only on missing/empty `description` or unparseable YAML; consider fallback parsing for unquoted colons in YAML values).

---

## 2. Notable Deviations & Alternative Formats Across Major AI Tools

### 2.1 Non-Technical / Consumer Surfaces (Key Boundary Shifts)

#### Claude.ai, Claude Desktop (Chat & Cowork), Claude API, & Microsoft 365 Add-ins
- **Archive upload instead of local directories:** On [claude.ai](https://claude.ai) and in **Claude Desktop's Chat and Cowork tabs**, custom skills are **account-side** and managed via UI upload (**Plugins → Add → Upload plugin** or **Customize → Skills → + Create skill → Upload a skill**) rather than read from a local filesystem directory ([Use skills in Claude](https://support.claude.com/en/articles/12512180-using-skills-in-claude), [Claude Code Skills — Cowork and cloud sessions](https://code.claude.com/docs/en/skills#use-skills-in-cowork-and-cloud-sessions)).
- **`.zip` vs. `.skill` archive format:**
  - The Help Center instructs users to upload a **`.zip`** whose top-level entry is the skill folder itself (`my-skill.zip → my-skill/SKILL.md`, *not* loose files at the ZIP root) ([How to create custom skills](https://support.claude.com/en/articles/12512198-creating-custom-skills)).
  - Anthropic's official [`anthropics/skills`](https://github.com/anthropics/skills) packager ([`package_skill.py`](https://github.com/anthropics/skills/blob/main/skills/skill-creator/scripts/package_skill.py)) produces a standard ZIP file with a **`.skill`** extension (`<skill-name>.skill`), preserving `<skill-name>/` as the root folder while excluding `__pycache__`, `node_modules`, `*.pyc`, `.DS_Store`, and root-level `evals/`.
- **Strict 6-field frontmatter enforcement (hard failure on extensions):** Claude.ai uploads, the Claude Skills API (`/v1/skills`), and `package_skill.py` ([`quick_validate.py`](https://github.com/anthropics/skills/blob/main/skills/skill-creator/scripts/quick_validate.py)) **reject any frontmatter key outside the 6 spec fields** with a hard error ([Using skill frontmatter outside Claude Code](https://code.claude.com/docs/en/skills#using-skill-frontmatter-outside-claude-code)):
  ```text
  Unexpected key(s) in SKILL.md frontmatter: argument-hint. Allowed properties are: allowed-tools, compatibility, description, license, metadata, name
  ```
- **Additional Anthropic platform constraints:** [Claude Platform Agent Skills docs](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) additionally specify that `name` and `description` cannot contain XML tags (`<` or `>`, also checked in `quick_validate.py`), and `name` cannot contain reserved words `anthropic` or `claude`. Skills uploaded via API run in a sandboxed container with no network access and no runtime package installation.
- **Internal documentation discrepancy to note:** Anthropic's consumer Help Center article ([How to create custom skills](https://support.claude.com/en/articles/12512198-creating-custom-skills)) refers to `skill.md` (lowercase), states a 200-character `description` limit, lists an optional `dependencies` field, and shows a title-case example `name: Brand Guidelines`. Meanwhile, the developer docs ([platform.claude.com](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview), [code.claude.com](https://code.claude.com/docs/en/skills)) and `quick_validate.py` enforce `SKILL.md`, 1,024-char `description`, lowercase kebab-case `name`, and strictly the 6 spec keys. Targeting the strict 6-field `agentskills.io` spec satisfies all validation paths.
- **Non-technical authoring & surfaces:** Cowork on **Claude for Mac** supports **Record a skill** (screen + audio recording up to ~10 minutes, Pro/Max/Ultra/Team only; unavailable on Windows, Free, Enterprise, or Chat) ([How to create custom skills](https://support.claude.com/en/articles/12512198-creating-custom-skills)). Enabled claude.ai account skills also surface in **Claude for Excel, PowerPoint, Word, and Outlook** Microsoft 365 add-ins ([Use skills in Claude](https://support.claude.com/en/articles/12512180-using-skills-in-claude)).
- **No automatic cross-surface upload sync:** Custom skills do not sync between claude.ai and the Claude API ([platform.claude.com](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview#cross-surface-availability)). Claude Code v2.1.273+ performs **one-way download sync** from claude.ai into `~/.claude/skills/synced/`, but never uploads local skills back to claude.ai ([code.claude.com/docs/en/skills](https://code.claude.com/docs/en/skills#skills-synced-from-claudeai)).

#### ChatGPT Desktop App & ChatGPT Web/Mobile (OpenAI)
- **Standalone vs. Plugins:** Standalone local skills work in the **ChatGPT desktop app**, Codex CLI, and IDE extension; skills distributed to **ChatGPT Web, Desktop, and Mobile (Chat & Work)** are packaged as **plugins** ([OpenAI Build skills](https://developers.openai.com/codex/skills)).
- **Sidecar metadata instead of custom `SKILL.md` frontmatter:** Rather than adding non-standard frontmatter keys to `SKILL.md`, OpenAI uses an optional **`agents/openai.yaml`** sidecar inside the skill directory for ChatGPT/Codex UI metadata (`interface.display_name`, `short_description`, `icon_small`, `icon_large`, `brand_color`, `default_prompt`), invocation policy (`policy.allow_implicit_invocation: false`), and MCP dependencies (`dependencies.tools`) ([OpenAI Build skills](https://developers.openai.com/codex/skills#optional-metadata)).
- **Non-technical authoring:** ChatGPT Work supports **Record & Replay** and `@skill-creator` ([OpenAI Build skills](https://developers.openai.com/codex/skills#create-a-skill)).

### 2.2 Coding-Agent Frontmatter & Format Extensions

| Tool | Extended Frontmatter / Format Deviations | Source |
| --- | --- | --- |
| **Claude Code** | All frontmatter fields optional (defaults `name` to dir name, `description` to first body line). Adds `when_to_use`, `argument-hint`, `arguments`, `disable-model-invocation`, `user-invocable`, `disallowed-tools`, `model`, `effort`, `context: fork`, `agent`, `background`, `hooks`, `paths`, `shell`. `allowed-tools` accepts space/comma-separated string or YAML list. Supports dynamic shell injection (`` !`cmd` ``, ` ```! `), `$ARGUMENTS` / `$N` substitution, legacy `.claude/commands/*.md`, and skill-folder-as-plugin via `.claude-plugin/plugin.json`. Reserves folder names `synced` and `anthropic-skills*`. | [code.claude.com/docs/en/skills](https://code.claude.com/docs/en/skills#frontmatter-reference) |
| **Cursor (now Grok Build)** | Docs migrated (`cursor.com/docs/context/skills` 308-redirects to `docs.grok.com/build/agents-window/skills`). Agents Window adds `paths` (legacy fallback `globs`), `disable-model-invocation`, `icon`, `color` (for Custom Modes). Terminal UI also accepts `when-to-use`/`when_to_use`, `argument-hint`, `user-invocable`, `allowed-tools` (accepted but does not grant/restrict tools), and ignores `model`/`effort`/`license`/`compatibility`. Supports nested organizational subfolders recursively under `skills/`. | [Grok Build — Agent skills](https://docs.grok.com/build/agents-window/skills#frontmatter-fields), [Terminal UI Skills](https://docs.grok.com/build/features/skills-plugins-marketplaces#skills) |
| **OpenAI Codex** | Keeps `SKILL.md` frontmatter aligned with the spec (`name`, `description`); places OpenAI-specific config in optional `agents/openai.yaml`. Duplicate skill names are **not merged**—both appear in selectors. Initial catalog budget defaults to 2% of context (or 8,000 chars), configurable up to 10,000 tokens via `skills.max_context_tokens`. | [developers.openai.com/codex/skills](https://developers.openai.com/codex/skills) |
| **VS Code / GitHub Copilot** | Requires `name` (invalid chars silently fail to load; must match parent directory) and `description`. Adds `argument-hint`, `user-invocable`, `disable-model-invocation`, `context: fork`. Copilot docs also document `license` and `allowed-tools`. Supports `#file:` relative references in body. Extensions can contribute skills via `package.json` `chatSkills`. `gh skill install` writes provenance metadata into `SKILL.md` frontmatter. | [VS Code Agent Skills reference](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference), [GitHub Copilot Adding agent skills](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/create-skills) |
| **Gemini CLI** | Uses YAML frontmatter (`name`, `description`) with a lenient fallback parser for unquoted colons ([`skillLoader.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/skills/skillLoader.ts)). Sanitizes `:\/<>*?"|` in `name` to `-`. `gemini skills install` natively extracts `.skill` ZIP archives ([`skillUtils.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/utils/skillUtils.ts)). Workspace skills require folder trust. | [Gemini CLI Skills](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md), [`skillLoader.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/skills/skillLoader.ts) |
| **Google Antigravity** | Only `description` is required; `name` is optional (defaults to folder name). Optional subdirectories documented as `references/`, `scripts/`, `examples/`, and `resources/`. Enforces runtime limits: 800 lines / 45 KiB per read, 24 KB preloaded body truncation, and a shared 20,000-token customization budget (evicting largest descriptions to name-only first). Supports `skills.json` discovery manifests for non-standard/nested paths. | [Antigravity Agent skills](https://antigravity.google/docs/skills), [Customization discovery](https://antigravity.google/docs/customization-discovery/) |
| **Windsurf (now Devin Desktop / Devin CLI)** | Docs migrated (`docs.windsurf.com/windsurf/cascade/skills` 308-redirects to `docs.devin.ai/desktop/devin-local/customizations`). Adds `argument-hint`, `model`, `subagent`, `agent`, `permissions` (`allow`/`deny`/`ask`), `triggers: [user, model]`. `allowed-tools` is a YAML list that only auto-approves (does not restrict tools). Legacy `.windsurf/workflows/` are **not** imported as skills. | [Devin Local Customizations](https://docs.devin.ai/desktop/devin-local/customizations), [Devin CLI Creating Skills](https://docs.devin.ai/cli/extensibility/skills/creating-skills), [Configuration Import](https://docs.devin.ai/cli/reference/configuration/read-config-from) |
| **OpenCode** | Accepts both directory-based `<name>/SKILL.md` (nested up to 6 levels deep) **and** flat root-level `<source>/<id>.md` files. **Skill ID is derived from path/filename (case-sensitive)**; frontmatter `name` is display-only. All frontmatter optional at runtime (skills without `description` aren't advertised to the model). Adds `metadata.opencode/autoinvoke: false` and `disable-model-invocation: true`. Supports remote HTTP catalogs (`index.json`) and MCP skills (`io.modelcontextprotocol/skills`). | [opencode.ai/docs/skills](https://opencode.ai/docs/skills) |

---

## 3. Skill Config Directories by AI Tool (Windows, macOS, Linux)

### 3.1 Master Comparison Table

> **Path notation:** On macOS/Linux, `~` resolves to `$HOME`. On Windows, `~` resolves to `%USERPROFILE%` (e.g., `C:\Users\<User>`), **except** where a tool explicitly uses `%APPDATA%` (Windsurf/Devin CLI) or system-level directories (`C:\Program Files\...`, `%ProgramData%\...`).

| Tool | Project-Local Paths | User / Global Paths (macOS & Linux) | User / Global Paths (Windows) | Reads `.agents/skills`? |
| --- | --- | --- | --- | --- |
| **Claude Code** | `.claude/skills/` (walked up to repo root; nested subdirs lazy-loaded on file access); `--add-dir` `.claude/skills/`; legacy `.claude/commands/` | `~/.claude/skills/` (or `$CLAUDE_CONFIG_DIR/skills/`); synced claude.ai cache `~/.claude/skills/synced/`; Enterprise: `/Library/Application Support/ClaudeCode/.claude/skills/` (macOS), `/etc/claude-code/.claude/skills/` (Linux/WSL) | `%USERPROFILE%\.claude\skills\` (or `%CLAUDE_CONFIG_DIR%\skills\`); Enterprise: `C:\Program Files\ClaudeCode\.claude\skills\` (legacy `C:\ProgramData\ClaudeCode\` is **not** read) | **No** (not documented as scanned) |
| **Claude Desktop** | **Chat / Cowork tabs:** None (account-side only). **Code tab:** Same as Claude Code (`.claude/skills/`) | **Chat / Cowork tabs:** Upload-only via UI (`claude.ai` account, `.zip`/`.skill`). **Code tab (local) & Desktop scheduled tasks:** `~/.claude/skills/` | **Chat / Cowork tabs:** Upload-only via UI. **Code tab (local) & Desktop scheduled tasks:** `%USERPROFILE%\.claude\skills\` | **No** |
| **Cursor (now Grok Build)** | **Agents Window:** `.agents/skills/`, `.cursor/skills/` (recursive + nested monorepo subdirs); compat: `.claude/skills/`, `.codex/skills/`. **Terminal UI:** `./.grok/skills/`, `.claude/skills/` | **Agents Window:** `~/.agents/skills/`, `~/.cursor/skills/` (only `~/.cursor/skills/` syncs to Cloud Agents); compat: `~/.claude/skills/`, `~/.codex/skills/`. **Terminal UI:** `~/.grok/skills/`, `~/.agents/skills/`, `~/.claude/skills/` | Same home-relative paths under `%USERPROFILE%\` (`%USERPROFILE%\.cursor\skills\`, `%USERPROFILE%\.agents\skills\`, etc.) *(Windows-specific deviation not documented — **Unverified** if any `%APPDATA%` path is used)* | **Yes** (project + user in Agents Window; user in Terminal UI) |
| **OpenAI Codex (CLI / Desktop / IDE)** | `.agents/skills/` (walked from `$CWD` up to repo root); `.codex/skills/` (from trusted project config layers) | `~/.agents/skills/`; deprecated `~/.codex/skills/` (`$CODEX_HOME/skills`); Admin: `/etc/codex/skills/` | `%USERPROFILE%\.agents\skills\`; deprecated `%USERPROFILE%\.codex\skills\` (`%CODEX_HOME%\skills`); Admin: `%ProgramData%\OpenAI\Codex\skills\` | **Yes** (primary native convention) |
| **GitHub Copilot / VS Code** | `.github/skills/`, `.claude/skills/`, `.agents/skills/` (note: VS Code Copilot harness UI focuses on `.github/skills/`, Local deprecated harness reads all three; GitHub Copilot & Copilot CLI docs list all three) | `~/.copilot/skills/`, `~/.agents/skills/` (VS Code Local harness also reads `~/.claude/skills/`; cloud sandboxes read `.copilot/skills` from dotfiles repo) | `%USERPROFILE%\.copilot\skills\`, `%USERPROFILE%\.agents\skills\` (VS Code Local harness also `%USERPROFILE%\.claude\skills\`) | **Yes** (project + user) |
| **Gemini CLI** | `.agents/skills/`, `.gemini/skills/` (requires workspace trust; `.agents/skills/` takes precedence over `.gemini/skills/`) | `~/.agents/skills/`, `~/.gemini/skills/` (uses `$GEMINI_CLI_HOME` if set, else `os.homedir()`; `.agents/skills/` wins over `.gemini/skills/`) | `%USERPROFILE%\.agents\skills\`, `%USERPROFILE%\.gemini\skills\` (or `%GEMINI_CLI_HOME%\...`) | **Yes** (project + user; higher precedence than `.gemini/skills/`) |
| **Google Antigravity** | `.agents/skills/` (walked up to repo root; legacy `.agent/`, `_agents/`, `_agent/` also recognized); optional `.agents/skills.json` manifest | `~/.gemini/config/skills/` (App, CLI, IDE); **IDE legacy:** `~/.gemini/antigravity/skills/`; **CLI-only:** `~/.gemini/antigravity-cli/skills/`, `~/.gemini/skills/` | `%USERPROFILE%\.gemini\config\skills\` (plus same home-relative legacy/CLI paths; `{user}` in `personal_customization_dir` uses `%USERNAME%`) | **Project only** (App/CLI/IDE do **not** list `~/.agents/skills/` globally) |
| **Windsurf (now Devin Desktop / Devin CLI)** | `.devin/skills/`, `.agents/skills/`, `.windsurf/skills/`, `.codeium/skills/`, `.kiro/skills/`; auto-imports `.claude/skills/`, `.github/skills/`, `.codex/skills/` | `~/.config/devin/skills/`, `~/.agents/skills/`, `~/.codeium/<channel>/skills/` (`windsurf`, `windsurf-next`, `windsurf-insiders`), `~/.kiro/skills/`; auto-imports `~/.copilot/skills/` (or `$COPILOT_HOME/skills/`), `~/.codex/skills/` | **`%APPDATA%\devin\skills\`** (`C:\Users\<User>\AppData\Roaming\devin\skills\`) instead of `~/.config/devin/skills/`; plus `%USERPROFILE%\.agents\skills\`, `%USERPROFILE%\.codeium\<channel>\skills\`, etc. | **Yes** (project + user) |
| **OpenCode** | `.opencode/skills/`, `.claude/skills/`, `.agents/skills/` (walked from `$CWD` up to filesystem root; code also scans singular `skill/` in config dirs); `opencode.json` `skills` array | `~/.config/opencode/skills/` (`$XDG_CONFIG_HOME/opencode/skills` or `$OPENCODE_CONFIG_DIR/skills`), `~/.claude/skills/`, `~/.agents/skills/` | **`%USERPROFILE%\.config\opencode\skills\`** (uses XDG `~/.config` even on Windows, not `%APPDATA%`; overridable via `XDG_CONFIG_HOME` / `OPENCODE_CONFIG_DIR`), `%USERPROFILE%\.claude\skills\`, `%USERPROFILE%\.agents\skills\` | **Yes** (project + user) |

---

### 3.2 Per-Tool Details & Precedence

#### 1. Claude Code
- **Sources:** [Extend Claude with skills](https://code.claude.com/docs/en/skills), [Explore the `.claude` directory](https://code.claude.com/docs/en/claude-directory), [Managed settings](https://code.claude.com/docs/en/managed-settings).
- **Locations:**
  - **Enterprise:** `<managed-settings-dir>/.claude/skills/<skill-name>/SKILL.md`, where `<managed-settings-dir>` is `/Library/Application Support/ClaudeCode/` (macOS), `/etc/claude-code/` (Linux & WSL), or `C:\Program Files\ClaudeCode\` (Windows; explicitly does **not** read legacy `C:\ProgramData\ClaudeCode\`).
  - **Personal:** `~/.claude/skills/<skill-name>/SKILL.md` (`%USERPROFILE%\.claude\skills\` on Windows; overridable via `CLAUDE_CONFIG_DIR`).
  - **Project:** `.claude/skills/<skill-name>/SKILL.md` walked up to the repo/worktree root. (On v2.1.277+, a git worktree without `.claude/skills/` falls back to the main checkout's project skills.)
  - **Nested:** `<subdir>/.claude/skills/` discovered lazily only when Claude reads/edits files under `<subdir>` (disabled while sandboxing is active).
  - **Additional directories:** `--add-dir` / `/add-dir` loads `<dir>/.claude/skills/` (unlike `permissions.additionalDirectories` in `settings.json`, which grants file access only).
  - **Plugins:** `<plugin>/skills/<skill-name>/SKILL.md` (namespaced `/plugin-name:skill-name`).
  - **Synced claude.ai account skills:** Downloaded into `~/.claude/skills/synced/` on terminal sessions signed in with a claude.ai account (v2.1.273+; one-way download only; edits overwritten on next sync).
- **Precedence:** Enterprise > Personal > Project (notably the **reverse** of the `agentskills.io` convention where project overrides user!). Skills override `.claude/commands/` files; plugin skills and nested/added-dir collisions remain available under namespaced prefixes (`/plugin:name`, `/apps/web:name`, `/cli:name`).

#### 2. Claude Desktop
- **Sources:** [Claude Code on desktop](https://code.claude.com/docs/en/desktop#use-skills), [Use skills in Claude](https://support.claude.com/en/articles/12512180-using-skills-in-claude), [Extend Claude with skills — Cowork and cloud sessions](https://code.claude.com/docs/en/skills#use-skills-in-cowork-and-cloud-sessions).
- **Critical split across tabs:**
  - **Chat & Cowork tabs:** Do **not** read `~/.claude/skills/` on disk. They load only skills enabled in the user's claude.ai account (`claude.ai/customize/skills/yours`), uploaded as `.zip`/`.skill` archives or provisioned by an org.
  - **Code tab (local sessions) & Desktop scheduled tasks:** Run locally on the machine and load `~/.claude/skills/` (`%USERPROFILE%\.claude\skills\`) plus project `.claude/skills/`, alongside account-synced skills.
  - **Code tab (SSH sessions):** Read `~/.claude/skills/` on the remote host, not the local machine.
  - **Code tab (Cloud sessions):** Load account skills and committed repo `.claude/skills/`, not local `~/.claude/skills/`.

#### 3. Cursor (now Grok Build)
- **Sources:** [Agent skills (Agents Window)](https://docs.grok.com/build/agents-window/skills) (permanent HTTP 308 redirect from `https://cursor.com/docs/context/skills`), [Skills, plugins & marketplaces (Terminal UI)](https://docs.grok.com/build/features/skills-plugins-marketplaces).
- **Locations:**
  - **Agents Window (Project):** `.agents/skills/`, `.cursor/skills/` (recursive category folders + nested monorepo package `.cursor/skills/` / `.agents/skills/` auto-scoped to their subdirectory), plus compatibility `.claude/skills/`, `.codex/skills/`.
  - **Agents Window (User):** `~/.agents/skills/`, `~/.cursor/skills/`, plus compatibility `~/.claude/skills/`, `~/.codex/skills/`.
  - **Terminal UI:** `./.grok/skills/` (walked up to repo root), `~/.grok/skills/`, `~/.agents/skills/`, Claude Code compatibility (`.claude/skills/`, `~/.claude/skills/`), plugins, and extra `[skills] paths` in `~/.grok/config.toml`.
  - **Cloud Agents sync caveat:** Turning on **Sync Skills for Cloud Agents** moves and syncs **only `~/.cursor/skills/`**—it does **not** sync `~/.agents/skills/` or project skills.

#### 4. OpenAI Codex (CLI / Desktop / ChatGPT Desktop App / IDE Extension)
- **Sources:** [Build skills](https://developers.openai.com/codex/skills), [`openai/codex` `host_roots.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs), [`codex-rs/config/src/loader/mod.rs`](https://github.com/openai/codex/blob/main/codex-rs/config/src/loader/mod.rs).
- **Locations:**
  - **Repo (`REPO`):** `$CWD/.agents/skills`, ancestor folders up to `$REPO_ROOT/.agents/skills`, plus `.codex/skills` from trusted project config layers ([`host_roots.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs)).
  - **User (`USER`):** `$HOME/.agents/skills` (`%USERPROFILE%\.agents\skills` on Windows) plus deprecated `$CODEX_HOME/skills` (`~/.codex/skills`) kept for backward compatibility ([`host_roots.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs)).
  - **Admin (`ADMIN`):** `/etc/codex/skills` on macOS/Linux; `%ProgramData%\OpenAI\Codex\skills` (default `C:\ProgramData\OpenAI\Codex\skills`) on Windows ([`loader/mod.rs`](https://github.com/openai/codex/blob/main/codex-rs/config/src/loader/mod.rs)).
  - **System (`SYSTEM`):** Bundled skills (`skill-creator`, `skill-installer`).
- **Disablement:** Via `[[skills.config]]` (`path` or `name`, `enabled = false`) in `~/.codex/config.toml`.

#### 5. GitHub Copilot / VS Code
- **Sources:** [Use Agent Skills in VS Code](https://code.visualstudio.com/docs/agent-customization/agent-skills), [Agent Skills reference (VS Code)](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference), [About agent skills (GitHub Docs)](https://docs.github.com/en/copilot/concepts/agents/about-agent-skills), [Adding agent skills for GitHub Copilot](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/create-skills), [Adding agent skills for GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/create-skills).
- **Locations:**
  - **Project:** `.github/skills/`, `.claude/skills/`, `.agents/skills/`.
  - **Personal:** `~/.copilot/skills/`, `~/.agents/skills/` (VS Code's deprecated Local harness also reads `~/.claude/skills/` and supports the deprecated `chat.agentSkillsLocations` setting).
  - **VS Code Harness-specific UI creation defaults:** Copilot harness → `.github/skills/` & `~/.copilot/skills/`; Claude harness → `.claude/skills/` & `~/.claude/skills/`; Codex harness → `.agents/skills/` & `~/.agents/skills/` (and experimental Codex integration also discovers workspace `.github/skills/`).
  - **Cloud sandbox sessions:** Personal skills can be supplied via `.copilot/skills` in a user's dotfiles repository (does not apply to GitHub Actions-based sessions).
  - **Copilot CLI:** Supports `/skills add <dir>` and `copilot skill add` for additional directories. (Note: Devin's import docs mention `$COPILOT_HOME/skills/` as an override for `~/.copilot/skills/`; whether GitHub's own Copilot docs document `COPILOT_HOME` is **Unverified** from the Copilot docs reviewed.)

#### 6. Gemini CLI
- **Sources:** [Agent Skills (Gemini CLI)](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md), [Creating Agent Skills](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/creating-skills.md), [`skillManager.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/skills/skillManager.ts), [`paths.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/paths.ts).
- **Locations & Precedence (lowest to highest):**
  1. Built-in skills
  2. Extension skills
  3. User skills: `~/.gemini/skills/`, then `~/.agents/skills/` (home resolved via `GEMINI_CLI_HOME` env var if set, else `os.homedir()` — `%USERPROFILE%` on Windows)
  4. Workspace skills (only loaded when workspace is trusted): `.gemini/skills/`, then `.agents/skills/`
- **Within each tier:** `.agents/skills/` takes precedence over `.gemini/skills/`.

#### 7. Google Antigravity
- **Sources:** [Agent skills](https://antigravity.google/docs/skills), [Customization discovery](https://antigravity.google/docs/customization-discovery/).
- **Locations:**
  - **Workspace:** `<workspace>/.agents/skills/<name>/SKILL.md` walked up from workspace folder to repo root (`.git`); does **not** descend below workspace folder. Legacy `.agent/`, `_agents/`, `_agent/` folder names are also recognized.
  - **Personal (shared across App, CLI, IDE):** `~/.gemini/config/skills/<name>/SKILL.md`.
  - **Antigravity IDE legacy:** `~/.gemini/antigravity/skills/`.
  - **Antigravity CLI-only (not read by App):** `~/.gemini/antigravity-cli/skills/` and `~/.gemini/skills/` (these take **highest precedence** in CLI and cannot be hidden by manifest `exclude` lists).
  - **Manifests & per-user repo folders:** `.agents/skills.json` and `~/.gemini/config/skills.json` (`entries`, `inherits`, `exclude`, `include_only`); `.gemini/config.json` supports `"personal_customization_dir": "people/{user}"` (`$USER` on Unix, `%USERNAME%` on Windows).
  - **Remote Agents:** Only repo `.agents/skills` and skills uploaded in **Customizations → Skills** load in remote sessions (local-only skills do not).
- **Scan depth:** Strictly **one level deep** (`skills/<name>/SKILL.md`). Nested category folders (e.g., `skills/database/migrate-schema/`) are skipped unless explicitly named in `skills.json`.
- **Precedence:** Personal repo folder > Workspace (incl. manifests) > `~/.gemini/config/` (incl. manifests) > Built-in (except CLI's `~/.gemini/antigravity-cli/skills/` and `~/.gemini/skills/`, which override all).

#### 8. Windsurf (now Devin Desktop / Devin Local & Devin CLI)
- **Sources:** [Devin Local Customizations](https://docs.devin.ai/desktop/devin-local/customizations) (permanent HTTP 308 redirect from `https://docs.windsurf.com/windsurf/cascade/skills`), [Skills Overview](https://docs.devin.ai/cli/extensibility/skills/overview), [Creating Skills](https://docs.devin.ai/cli/extensibility/skills/creating-skills), [Configuration Import](https://docs.devin.ai/cli/reference/configuration/read-config-from).
- **Locations:**
  - **Project:** `.devin/skills/`, `.agents/skills/`, `.windsurf/skills/`, `.codeium/skills/`, `.kiro/skills/`, plus auto-imported `.claude/skills/`, `.github/skills/`, `.codex/skills/` (configurable via `read_config_from`).
  - **Global (macOS/Linux):** `~/.config/devin/skills/`, `~/.agents/skills/`, `~/.codeium/<channel>/skills/` (`windsurf`, `windsurf-next`, `windsurf-insiders`), `~/.kiro/skills/`, plus auto-imported `~/.copilot/skills/` (`$COPILOT_HOME/skills/`) and `~/.codex/skills/` (explicitly ignores `CODEX_HOME`).
  - **Global (Windows):** Explicitly uses **`%APPDATA%\devin\skills\<name>\SKILL.md`** (`C:\Users\<YourUser>\AppData\Roaming\devin\skills\`) instead of `~/.config/devin/skills/`, alongside `%USERPROFILE%\.agents\skills\`, `%USERPROFILE%\.codeium\<channel>\skills\`, etc.

#### 9. OpenCode
- **Sources:** [OpenCode Skills](https://opencode.ai/docs/skills), [`packages/util/src/global-roots.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/util/src/global-roots.ts), [`packages/util/src/global.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/util/src/global.ts), [`packages/core/src/config/plugin/skill.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/config/plugin/skill.ts).
- **Locations:**
  - **Global:** `~/.config/opencode/skills/` (`$XDG_CONFIG_HOME/opencode/skills`, or `$OPENCODE_CONFIG_DIR/skills` — note [`global-roots.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/util/src/global-roots.ts) uses `path.join(os.homedir(), ".config", "opencode")` on **all platforms including Windows**, not `%APPDATA%`), plus compatibility `~/.claude/skills/` and `~/.agents/skills/`.
  - **Project:** `.opencode/skills/`, `.claude/skills/`, `.agents/skills/` walked upward from `$CWD` to filesystem root (and in code, `ConfigSkillPlugin` scans both `skill/` singular and `skills/` plural inside config directories).
  - **Custom sources:** `skills` array in `opencode.json` / `opencode.jsonc` (local paths or HTTP catalog URLs).
- **Precedence (lowest to highest):** Built-in → `.claude/skills` (global, then ancestor→CWD) → `.agents/skills` (global, then ancestor→CWD) → `~/.config/opencode/skills` → project `.opencode/skills` (ancestor→CWD) → explicit `skills` config entries.

#### 10. The Cross-Agent `.agents/skills` Convention
- **Primary-source status:** The Agent Skills specification itself (`specification.mdx`) intentionally does **not** mandate directory locations. However, the official client implementation guide ([`adding-skills-support.mdx`](https://github.com/agentskills/agentskills/blob/main/docs/client-implementation/adding-skills-support.mdx)) explicitly documents `<project>/.agents/skills/` and `~/.agents/skills/` as the **cross-client interoperability convention**, recommending clients scan both their native `.<client>/skills/` and `.agents/skills/`, with project overriding user.
- **Real-world adoption gaps (verified):**
  - **Full project + user `.agents/skills/` adoption:** OpenAI Codex, Cursor/Grok Build (Agents Window), GitHub Copilot / VS Code, Gemini CLI, Windsurf/Devin, OpenCode.
  - **Project-only `.agents/skills/` adoption:** Google Antigravity reads `<workspace>/.agents/skills/` but uses `~/.gemini/config/skills/` globally (does **not** document scanning `~/.agents/skills/`).
  - **No native `.agents/skills/` adoption:** **Claude Code** and **Claude Desktop** do **not** scan `.agents/skills/` or `~/.agents/skills/` (Claude Code reads `.claude/skills/` and `~/.claude/skills/` only).
  - **Cloud sync gap:** Even where `~/.agents/skills/` is read locally (e.g., Cursor/Grok Build Agents Window), cloud sync features may sync only the vendor-native directory (`~/.cursor/skills/`).

---

## 4. Symlink, Junction & Filesystem Caveats

### 4.1 Per-Tool Symlink & Junction Behavior (Primary-Source Verified)

| Tool | Symlink / Junction Support & Documented Caveats | Primary Source |
| --- | --- | --- |
| **Claude Code** | **Supported for local skill directories:** A `<skill-name>` entry in enterprise, personal, or project `.claude/skills/` may be a symlink to a directory elsewhere on disk; Claude Code follows it and **deduplicates** so a skill loads once even if multiple locations point to the same target. **Plugin/marketplace caveat:** When caching plugins, symlinks resolving *inside the plugin* are preserved as relative symlinks; symlinks resolving *elsewhere in the same marketplace* are dereferenced (copied); symlinks pointing *outside the marketplace* are **skipped for security** (for local-path or `copy`-mode plugins, only in-plugin symlinks are preserved). **Windows caveat:** Official docs explicitly note that creating directory symlinks on Windows requires `mklink /D` from an **elevated Command Prompt** or enabling **Windows Developer Mode**. | [code.claude.com/docs/en/skills](https://code.claude.com/docs/en/skills#choose-where-skills-load), [host-marketplace.md](https://code.claude.com/docs/en/plugins/host-marketplace#share-files-within-a-marketplace-with-symlinks) |
| **OpenAI Codex** | **Explicitly supported:** Docs state Codex *"supports symlinked skill folders and follows the symlink target when scanning these locations."* First-party source ([`discovery.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/loader/discovery.rs), [`loader/mod.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/loader/mod.rs)) confirms `follow_directory_symlinks: layout != SkillDiscoveryLayout::System`, bounded by `MAX_SCAN_DEPTH = 6`, `MAX_SKILLS_DIRS_PER_ROOT = 2000`, and `MAX_SKILLS_ENTRIES_PER_ROOT = 20_000`. Source also notes that directory walks can omit **file symlinks**, so `agents/openai.yaml` uses a fallback probe. | [developers.openai.com/codex/skills](https://developers.openai.com/codex/skills#where-to-save-skills), [`discovery.rs`](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/loader/discovery.rs) |
| **Gemini CLI** | **Uses NTFS directory junctions on Windows:** `gemini skills link` explicitly calls `fs.symlink(skillSourceDir, destPath, process.platform === 'win32' ? 'junction' : 'dir')` with the source comment *"Use 'junction' on Windows to avoid EPERM errors — junctions don't require elevated privileges or Developer Mode (fixes #24816)"*. Skill discovery uses `glob(['SKILL.md', '*/SKILL.md'], ...)` (one level deep). | [`skillUtils.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/utils/skillUtils.ts#L276-L282), [`skillLoader.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/skills/skillLoader.ts#L154-L160) |
| **OpenCode** | **Follows symlinks & watches resolved targets:** [`skill-scan.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/config/plugin/skill-scan.ts) checks `entry.type === "SymbolicLink"` and calls `fs.stat(target)` to resolve whether it points to a file or directory; [`config/plugin/skill.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/config/plugin/skill.ts) calls `fs.realPath(...)` and watches both the link and its resolved target. Traversal is bounded by `MAX_DEPTH = 6` (no visited-inode cycle set, so cycles terminate at depth 6). | [`skill-scan.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/config/plugin/skill-scan.ts), [`config/plugin/skill.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/config/plugin/skill.ts) |
| **Cursor (Grok Build)** | **Unverified** — official skills documentation does not document symlink or Windows junction behavior. | [docs.grok.com/build/agents-window/skills](https://docs.grok.com/build/agents-window/skills) |
| **VS Code / GitHub Copilot** | **Unverified** — official VS Code and GitHub Copilot Agent Skills docs do not document symlink or Windows junction behavior. | [VS Code Agent Skills ref](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference), [GitHub Copilot docs](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/create-skills) |
| **Google Antigravity** | **Unverified** — official docs do not document symlink/junction behavior (instead recommending `skills.json` discovery manifests with absolute paths to share skills across projects). | [Customization discovery](https://antigravity.google/docs/customization-discovery/) |
| **Windsurf (Devin)** | **Unverified** — official Devin Desktop / Devin CLI docs do not document symlink/junction behavior. | [Devin CLI Skills Overview](https://docs.devin.ai/cli/extensibility/skills/overview) |
| **Claude Desktop (Chat/Cowork)** | **Not applicable** — upload-only archive model (`.zip`/`.skill`), no local filesystem directory discovery. | [Use skills in Claude](https://support.claude.com/en/articles/12512180-using-skills-in-claude) |

### 4.2 Cross-Platform & Filesystem Caveats to Watch

1. **Windows directory symlinks vs. junctions:** Creating a Windows NTFS directory symlink (`mklink /D`) fails with `EPERM` unless running elevated or with Windows Developer Mode enabled ([Claude Code host-marketplace docs](https://code.claude.com/docs/en/plugins/host-marketplace#share-files-within-a-marketplace-with-symlinks), [Gemini CLI `skillUtils.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/utils/skillUtils.ts#L276-L282)). NTFS directory **junctions** (`mklink /J` / Node `fs.symlink(..., 'junction')`) work without elevation or Developer Mode, require absolute target paths, and target directories only (not individual files).
2. **Windows global-config path divergence:** Tools do **not** agree on where user-global skills live on Windows:
   - `%USERPROFILE%\.<tool>\skills\` or `%USERPROFILE%\.agents\skills\` — Claude Code, Codex, Copilot/VS Code, Gemini CLI, Cursor/Grok Build, Antigravity (`%USERPROFILE%\.gemini\config\skills\`).
   - `%USERPROFILE%\.config\opencode\skills\` — OpenCode (XDG-style even on Windows, per [`global-roots.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/util/src/global-roots.ts)).
   - `%APPDATA%\devin\skills\` (`AppData\Roaming\devin\skills\`) — Windsurf / Devin CLI ([Devin CLI Skills Overview](https://docs.devin.ai/cli/extensibility/skills/overview#where-skills-live)).
3. **Scan depth inconsistency across tools:**
   - **1 level deep only (`skills/<name>/SKILL.md`):** Google Antigravity (unless declared in `skills.json`) and Gemini CLI (`['SKILL.md', '*/SKILL.md']`).
   - **Recursive (up to depth 6 / arbitrary):** Cursor/Grok Build (category folders inside `skills/`), OpenAI Codex (`MAX_SCAN_DEPTH = 6`), OpenCode (`MAX_DEPTH = 6`).
   - *Takeaway:* Keeping every skill directly at `<skills-root>/<skill-name>/SKILL.md` (1 level deep) is required for universal compatibility.
4. **Filename casing & path separators:**
   - The spec, `skills-ref`, GitHub Copilot, OpenCode, and Linux/case-sensitive macOS filesystems require exact uppercase **`SKILL.md`**.
   - VS Code explicitly recommends Unix-style `/` separators in relative references inside `SKILL.md` for OS portability ([VS Code Agent Skills reference](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference#body)).
   - Antigravity's `skills.json` manifest does **not** expand `~` — absolute paths must be written out ([Customization discovery](https://antigravity.google/docs/customization-discovery/)).
5. **Collision precedence is not uniform:**
   - Most tools follow `agentskills.io`'s recommendation (**project overrides user**): Codex (no merge—shows both), Gemini CLI, Antigravity (except CLI-only `~/.gemini/skills`), OpenCode.
   - **Claude Code is inverted:** Enterprise > **Personal** > Project ([Resolve skills that share a name](https://code.claude.com/docs/en/skills#resolve-skills-that-share-a-name)).
6. **Copy vs. Symlink trade-offs for cloud/remote/archive targets:**
   - Symlinks/junctions only work for **local** filesystem-scanning tools. Cloud agents (Claude Cowork/Cloud, Cursor/Grok Cloud Agents, Antigravity Remote Agents, Copilot Cloud Agent) and ZIP/archive upload targets (claude.ai, Claude Desktop Chat/Cowork, Skills API) require either committed repo files or packaged copies/uploads.
