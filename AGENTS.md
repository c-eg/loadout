## Repo references

- **Writing or changing code**: read `CODING_STANDARDS.md` first, for what lint can't check. Before you finish, run `pnpm check`, fix every error and any warning your change caused.
- **`SKILL.md` format, frontmatter validation, or provider extensions**: read `docs/research/skill-format-and-deviations.md`.
- **Target config directories, tool-owned folders, precedence or `.agents/skills`**: read only `## 1.` of `docs/research/provider-paths-and-symlinks.md`.
- **OS symlinks/junctions or filesystem differences**: read only `## 2.` of `docs/research/provider-paths-and-symlinks.md`.
- **`~/.gemini/` disambiguation (Gemini CLI vs Antigravity)**: read only `## 4.` of `docs/research/gemini-cli-vs-antigravity-detection.md`.
- **Build, CI, Windows file locks, headless Electron or worktree review base** — see `docs/agents/build-and-ci.md`.
- **Sample data or UI flows** — give the user `pnpm dev` and where to click from `docs/agents/dev-data.md`. For exact counts or persistent states, see `.agents/skills/loadout-sandbox/SKILL.md`.
- **Test seams, fixtures or UI review** — see `docs/agents/testing.md`.
- **Screenshots, mockups and prototypes** — show only dark mode, including in PR evidence. Still check light mode and describe issues in words. Show light mode only for light-theme changes or the README’s paired hero images.
- **Pull requests with visible changes** — upload screenshots as GitHub attachments and embed them under Evidence in the PR description. Never commit PR-only images. See `docs/agents/screenshots.md` for capture and uploads from Markdown-only tools. Skip screenshots for nonvisual changes.
- **Automated launches** — preserve OS focus. Set `LOADOUT_HEADLESS=1` for direct `pnpm dev` or `pnpm start` runs and hide background consoles. Start Vite servers, including `pnpm prototype`, with `--no-open`. Vite reads `--open false` as a path and opens the browser at `/false`.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`c-eg/loadout`) via `gh`; read issues with `gh issue view <n> --json number,title,body,labels,comments`. See `docs/agents/issue-tracker.md` for all conventions.

### Triage labels

Default five-label triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
