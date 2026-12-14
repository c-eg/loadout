## Repo references

- **`SKILL.md` format, frontmatter validation, or provider extensions**: read `docs/research/skill-format-and-deviations.md`.
- **Target config directories, tool-owned folders, precedence, `.agents/skills`, or OS symlinks/junctions**: read `docs/research/provider-paths-and-symlinks.md` (and `docs/research/gemini-cli-vs-antigravity-detection.md` for `~/.gemini/` disambiguation).
- **Build/CI constraints, Windows file-lock retries, headless Electron runs (`LOADOUT_HEADLESS`), Electron screenshots, or the `/code-review` base in worktrees**: see `docs/agents/build-and-ci.md`.
- **Test seams, sandboxes, or fixtures**: see `docs/agents/testing.md`.
- **Never steal OS focus when launching Electron**: `pnpm test:e2e`, `scripts/capture-screenshots.mjs`, and Playwright-launched runs stay hidden by default (`LOADOUT_HEADLESS=1`); if you run `pnpm dev` or `pnpm start` directly during automated work, set `LOADOUT_HEADLESS=1`.

## Handoff

- **Before handing off Electron or OS-specific changes** (`src/main/`, `src/preload/`, `e2e/`, or platform-dependent code): open a draft PR so CI verifies the macOS and Linux builds and E2E tests.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`c-eg/loadout`) via `gh`; read issues with `gh issue view <n> --json number,title,body,labels,comments`. See `docs/agents/issue-tracker.md` for all conventions.

### Triage labels

Default five-label triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
