# Electron screenshots

Build the revision under review with `pnpm build`. Run `node scripts/capture-screenshots.mjs --help` for current options. Keep scenario scripts and working PNGs in the OS temp directory.

## Pull request descriptions

Embed screenshots under **Evidence** in every PR that changes what users see. Skip screenshots for nonvisual changes such as CI-only work.

1. Capture the affected screen on the base and head revisions with the same window size, theme and sample data. For a new screen, show the new state. Include a focused example when interaction reveals the change.
2. Inspect each PNG before publishing. Use sample data and keep personal paths, real accounts, tokens and private repository details out of public images.
3. Upload the PNGs as GitHub attachments and embed them with descriptive alt text. Never commit PR-only images to any branch.
4. After saving the description, verify each image loads without signing in. GitHub may return a 404 before the attachment appears in the PR. Refresh screenshots if the UI changes during review.

### Upload from a Markdown-only PR tool

For tools such as T3 Code, run this from the project root with the paths of the reviewed PNGs. The command uses your existing GitHub CLI sign-in and requires push access to `c-eg/loadout`.

```sh
node scripts/upload-pr-screenshots.ts "/path/to/before.png" "/path/to/after.png"
```

The command uploads each file to the public repository and prints its name and attachment URL. It leaves the PR unchanged. Use the returned URLs in the PR tool's create or update action. Preserve the surrounding description when replacing images. If an upload fails, reuse the URLs already printed and retry only the remaining files.

### Upload from GitHub or its CLI

Drag the PNGs into GitHub's description editor or use [GitHub CLI attachments](https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli). For example, put the full updated description in a temporary `body.md` beside the PNGs, with references such as `![Library with Target filters](./after.png)`. Run this from that directory, replacing `PR_NUMBER` with the actual number.

```sh
gh pr edit PR_NUMBER --repo c-eg/loadout --body-file body.md --attach ./before.png --attach ./after.png
```

GitHub CLI replaces matching image paths in place and appends unreferenced files. If it reports a partial failure, check the saved description before retrying.

## Choose what to capture

- **Full content** — Loadout scrolls inside the shell. A plain Playwright full-page screenshot stops at the window height. The capture script temporarily expands the shell, so measure viewport layout before that expansion.
- **Native controls on Windows** — Web screenshots omit the overlay. Use `--native-window` for an idle, viewport-only capture. The fixture shows a non-focusable window off every display and off the taskbar so Windows can paint it for `PrintWindow`. Synthetic pointer moves cannot hold native hover or pressed states.
- **Full Target paths** — Rows end a long Skills Folder path with an ellipsis, and the default Windows temp path is long enough to trigger it. When the path is part of the change, pass `--temp-root C:\lt` (`tempRoot` for `launchCaptureSession`) and `--full-target-paths`. The session then sits under that short folder, and the run fails instead of capturing a cut-off path. In scenario scripts call `assertFullTargetPaths(page)` on the Targets screen, or `truncatedTargetPaths(page)` to list the cut-off rows. Closing the session removes its folder and any part of the root it created.
- **Zoom and DPI** — Page zoom changes the available layout space. Display scale changes the number of device pixels per DIP. Vary them independently. At 100% display scale the idle Windows caption cells should measure 46 × 32 pixels with centred glyphs.

## Reproduce a scenario

Use `withCaptureSession` and the UI helpers from `e2e/loadout-ui.ts` against the temporary profile. Wait for the visible result of each action before capturing. Use a fake GitHub account for account screens so requests stay local and credentials stay out of the real keychain.

For comparisons use `withBuiltRef` and seed both builds through the UI so storage schema changes do not affect the comparison. Keep Windows worktree paths short to avoid path-length failures during installation and cleanup.
