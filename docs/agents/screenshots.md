# Electron screenshots

Build the revision under review with `pnpm build`. Run `node scripts/capture-screenshots.mjs --help` for current options. Keep scenario scripts and PNGs in the OS temp directory. Share screenshots locally in chat while the repo is private. Publish images only on explicit request.

## Choose what to capture

- **Full content** — Loadout scrolls inside the shell. A plain Playwright full-page screenshot stops at the window height. The capture script temporarily expands the shell, so measure viewport layout before that expansion.
- **Native controls on Windows** — Web screenshots omit the overlay. Use `--native-window` for an idle, viewport-only capture. The fixture shows a non-focusable window off every display and off the taskbar so Windows can paint it for `PrintWindow`. Synthetic pointer moves cannot hold native hover or pressed states.
- **Zoom and DPI** — Page zoom changes the available layout space. Display scale changes the number of device pixels per DIP. Vary them independently. At 100% display scale the idle Windows caption cells should measure 46 × 32 pixels with centred glyphs.

## Reproduce a scenario

Use `withCaptureSession` and the UI helpers from `e2e/loadout-ui.ts` against the temporary profile. Wait for the visible result of each action before capturing. Use a fake GitHub account for account screens so requests stay local and credentials stay out of the real keychain.

For comparisons use `withBuiltRef` and seed both builds through the UI so storage schema changes do not affect the comparison. Keep Windows worktree paths short to avoid path-length failures during installation and cleanup.
