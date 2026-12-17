## Repo references

- **`SKILL.md` format, frontmatter validation, or provider extensions**: read `docs/research/skill-format-and-deviations.md`.
- **Target config directories, tool-owned folders, precedence, `.agents/skills`, or OS symlinks/junctions**: read `docs/research/provider-paths-and-symlinks.md` (and `docs/research/gemini-cli-vs-antigravity-detection.md` for `~/.gemini/` disambiguation).
- **Build, CI, Windows file locks, headless Electron or worktree review base** — see `docs/agents/build-and-ci.md`.
- **Test seams, fixtures or UI review** — see `docs/agents/testing.md`.
- **Pull requests with visible changes** — upload screenshots as GitHub attachments and embed them under Evidence in the PR description. Never commit PR-only images. See `docs/agents/screenshots.md` for capture and uploads from Markdown-only tools. Skip screenshots for nonvisual changes.
- **Automated launches** — preserve OS focus. Set `LOADOUT_HEADLESS=1` for direct `pnpm dev` or `pnpm start` runs and hide background consoles.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`c-eg/loadout`) via `gh`; read issues with `gh issue view <n> --json number,title,body,labels,comments`. See `docs/agents/issue-tracker.md` for all conventions.

### Triage labels

Default five-label triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
