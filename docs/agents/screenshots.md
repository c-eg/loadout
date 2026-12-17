# Electron screenshots

Build the revision under review with `pnpm build`. Run `node scripts/capture-screenshots.mjs --help` for current options. Keep scenario scripts and working PNGs in the OS temp directory.

## Pull request descriptions

Embed screenshots under **Evidence** in every PR that changes what users see. Skip screenshots for nonvisual changes such as CI-only work.

1. Capture the affected screen on the base and head revisions with the same window size, theme and sample data. For a new screen, show the new state. Include a focused example when interaction reveals the change.
2. Inspect each PNG before publishing. Use sample data and keep personal paths, real accounts, tokens and private repository details out of public images.
3. Attach the PNGs directly to the GitHub description or publish them under `<pr-number>/` on the separate `pr-screenshots` branch. For the branch option, start from its latest commit, preserve other PRs' images and link to the full screenshot commit SHA. Keep review images out of the feature branch.
4. Use descriptive alt text, verify the images load without signing in and refresh them if the UI changes during review.

Example for a screenshot hosted on the branch

```markdown
![Library filtered to Modified copies in Cursor](https://raw.githubusercontent.com/c-eg/loadout/<screenshot-commit-sha>/<pr-number>/filtered.png)
```

## Choose what to capture

- **Full content** — Loadout scrolls inside the shell. A plain Playwright full-page screenshot stops at the window height. The capture script temporarily expands the shell, so measure viewport layout before that expansion.
- **Native controls on Windows** — Web screenshots omit the overlay. Use `--native-window` for an idle, viewport-only capture. The fixture shows a non-focusable window off every display and off the taskbar so Windows can paint it for `PrintWindow`. Synthetic pointer moves cannot hold native hover or pressed states.
- **Zoom and DPI** — Page zoom changes the available layout space. Display scale changes the number of device pixels per DIP. Vary them independently. At 100% display scale the idle Windows caption cells should measure 46 × 32 pixels with centred glyphs.

## Reproduce a scenario

Use `withCaptureSession` and the UI helpers from `e2e/loadout-ui.ts` against the temporary profile. Wait for the visible result of each action before capturing. Use a fake GitHub account for account screens so requests stay local and credentials stay out of the real keychain.

For comparisons use `withBuiltRef` and seed both builds through the UI so storage schema changes do not affect the comparison. Keep Windows worktree paths short to avoid path-length failures during installation and cleanup.
