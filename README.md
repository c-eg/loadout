<h1 align="center">Loadout</h1>

<p align="center">The open-source desktop manager for AI skills.</p>

<p align="center">
  <a href="#get-started"><strong>Get started</strong></a> ·
  <a href="#supported-ai-tools">Supported AI tools</a> ·
  <a href="#development">Development</a> ·
  <a href="#documentation">Docs</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./.github/readme/hero-light.png" />
    <img src="./.github/readme/hero-light.png" width="100%" alt="The Claude Code page in Loadout’s Library. A list of AI tools beside it shows how many Skills each has, and that three updates are waiting. Eight of eleven Skills are on, with a switch for each Skill from acme/dev-tools." />
  </picture>
</p>

Install a **Skill** from GitHub once, then choose which [AI tools](#supported-ai-tools) get a copy. Loadout tracks each Skill's version and repository in a local **Library** so you can update Skills across tools without overwriting modified copies.

## Highlights

- **Install from GitHub** - Paste a repository or folder link, inspect files and script warnings, and choose which AI tools receive a copy. Public repositories work without Git or an account; connect [GitHub CLI](https://cli.github.com/) under **Settings → GitHub** for private repositories and higher API rate limits.
- **Manage per AI tool** - Turn Skills on or off for each AI tool from one Library, or enable everything from selected repositories at once.
- **Safe updates** - Check for Skill updates on a schedule or on demand. Loadout never overwrites modified copies without your permission. Filter the Library to find Skills modified or added outside Loadout.
- **Copies, not symlinks** - One-way copies (`Source → Library → Skills Folders`) work offline, avoid symlink quirks and permission issues, and keep modified copies isolated.
- **Optional Windows tray** - Start quietly at sign-in and keep update checks running in the background.

## Get started

Download the **Windows x64** installer (`Loadout-<version>-Windows-x64.exe`) from [GitHub Releases](https://github.com/c-eg/loadout/releases) - installs per user without administrator access - or [run from source](#development).

The installer is unsigned, so Windows SmartScreen may warn on first run. Only proceed if you downloaded it from Loadout's GitHub Releases; a `.sha256` checksum file is published beside each installer for optional verification.

Run a newer installer to upgrade in place while keeping your Library and settings. Uninstall from Windows **Settings → Apps → Installed apps** (with an option to also delete `%APPDATA%\Loadout Desktop`).

## Supported AI tools

Enable any detected AI tool in **Settings → AI tools** to let Loadout manage its **Skills Folder**.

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

## Development

Requires **Node.js 24** and **pnpm 10**.

```sh
git clone https://github.com/c-eg/loadout.git
cd loadout
pnpm install
pnpm dev
```

`pnpm dev` opens [sample data](./docs/agents/dev-data.md) in a new temporary home every time. To keep changes between launches, run `pnpm build` and `pnpm start`. Preview uses a separate development profile and sandboxed Skills Folders. Only set `LOADOUT_REAL_TARGETS=1` for `pnpm start` if you intend to write to your real AI tool folders (see [ADR 0010](./docs/adr/0010-isolate-development-from-packaged-loadout.md)).

```sh
pnpm dev           # run with hot reload and fresh sample data
pnpm start         # preview the last build with persistent development data
pnpm check         # lint, unused code, format, type and Vitest checks
pnpm build         # build main, preload, and renderer into out/
pnpm test:e2e      # run Electron Playwright tests
pnpm package:dir   # build an unpackaged desktop app under dist/
```

See [Build, CI, and packaging](./docs/agents/build-and-ci.md) for Linux sandbox setup, platform installers, and release workflows.

## Documentation

- [Domain glossary](./GLOSSARY.md)
- [Architecture decision records](./docs/adr/)
- [Coding standards](./CODING_STANDARDS.md)
- [Build, CI, and packaging](./docs/agents/build-and-ci.md)
- [Testing guide](./docs/agents/testing.md)

## License

[MIT](./LICENSE)
