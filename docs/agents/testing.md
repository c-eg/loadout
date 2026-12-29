# Testing Seams

These are the pre-agreed seams for `/tdd`.

Test external behavior through public boundaries against real temporary directories, faking only true external boundaries (local HTTP fake GitHub, GitHub CLI, file manager).

1. **Core Engine** (`src/core/**/*.test.ts`, Vitest): drive `CoreEngine` via `useCoreSandbox()` on real temp folders with faked external boundaries.
2. **Renderer** (`src/renderer/**/*.test.ts`, Vitest + Vue Testing Library): mount `App` via `renderLoadout(sandbox.launchEngine())`; inject faults by spreading the engine and overriding one method. Before asserting on disk, wait for the visible outcome that marks the change as landed: a switch reaching its new state (`waitForSwitch`), a notice about Drift leaving, or a Skill's row appearing (`findSkillRow`). An empty profile opens first-launch setup without a menu bar, so install a Skill or enable a Target first unless setup is what you're testing.
3. **Electron** (`e2e/*.spec.ts`, Playwright): boot built `out/` against temp `userData` and fake GitHub, from `useElectronFixture()` in `e2e/electron-fixture.ts`, to verify preload/IPC wiring. Drive the UI with `e2e/loadout-ui.ts`, shared with `scripts/capture-screenshots.mjs`. Screens stay mounted and share one read of the Library, which looks at the disk again on window focus and after a change, not on every switch between them, so after changing files on disk call `regainFocus` before expecting the change on screen.
   The [opt-in packaged smoke](./build-and-ci.md#packaged-desktop-checks) in `e2e/packaged.ts` shares the Electron sandbox, branding and native control checks in `e2e/electron.ts`. Its separate Playwright config keeps packaged launches out of routine runs.
   The [Windows installer check](./build-and-ci.md#windows-x64-installer) runs the same smoke against an installed executable. Run it only on a disposable desktop. Its separate config keeps installation and removal out of both routine tests and `pnpm test:packaged`.
4. **GitHub CLI** (`src/core/github-cli.test.ts`, Vitest): start a fake `gh` program with `createGitHubCli` to check its arguments, environment and where Loadout finds it. Everything above it fakes the `GitHubCli` interface.
5. **Main process IPC** (`src/main/**/*.test.ts`, Vitest): invoke `registerLoadoutBridgeHandlers` directly against a stub `WebContents`, with `electron` mocked so the preload's `window.loadout` calls round-trip to it, to verify channel wiring and `senderFrame` checks.
6. **GitHub limit rules** (`src/core/sources/github-limit-rules.test.ts`, Vitest): call the pure functions in `github-limit-rules.ts` with a last known allowance, a reply and a time, in tables. Use this for how replies change the count, window, waits and backoff. Saving, requests in progress and what the user sees stay in the Core Engine tests.

## Chromium layout tests

Run `pnpm exec playwright install chromium --only-shell` once after installing or updating Playwright, then `pnpm test:renderer`. Tests in `e2e/*.browser.ts` use the built renderer, a fresh browser context and a temporary Core Engine with local fake GitHub. Use this for layout, focus, hover and motion. Keep business rules and state transitions in Vitest.

Use Electron for IPC, native chrome, real zoom, storage, progress events, tray behaviour and restarts. Prefix critical desktop test titles with `@smoke` to include them in every code PR. Run `pnpm test:smoke` for that subset or `pnpm test:regression` for the entire Electron suite with two workers. Use `pnpm test:e2e` for a serial run.

## Electron accessibility gate

Run `pnpm test:accessibility` for the accessibility suites used in CI, which is every spec in `e2e` whose name starts with `accessibility` or `visual-accessibility`. The full Electron suite includes them. In Light and Dark, `@axe-core/playwright` checks the built Chromium renderer against the [ADR-0013](../adr/0013-accessibility-and-notification-standards.md) requirements for WCAG 2.2 A and AA, including computed text contrast. The `best-practice` tag also checks heading order and landmarks. Axe finishes in the same renderer to avoid opening a second Electron window.

Add new views and states inside the theme loop of the spec for that part of the app: [accessibility.spec.ts](../../e2e/accessibility.spec.ts) for the Library, [accessibility-add-skills.spec.ts](../../e2e/accessibility-add-skills.spec.ts) or [accessibility-settings.spec.ts](../../e2e/accessibility-settings.spec.ts). Drive the UI, assert the distinguishing content is visible, then call `scan(page, "State name")` from `e2e/axe.ts` while the menu, dialog or notification is still open. Fix every reported violation without excluding elements or disabling rules. Keep Vitest coverage for focus and announcements, and verify screen-reader behaviour manually.

For Settings, use `withCaptureSession` with `githubConnection: "disconnected"`. It routes requests to a local fake GitHub (`session.github`) and puts a fake `gh` first on `PATH` (`session.gh`), so no real account or keychain is used. Change what GitHub CLI answers with `gh.set`. Loadout passes over a `gh` it can't use for another one, so `scripts/github-fixture.cjs` refuses to start any but the fake. For a missing GitHub CLI, answer over IPC as `accessibility-settings.spec.ts` does. Stub `clipboard.writeText` before copying anything.

## Shared fixtures

- `src/core/testing/` — use `core-sandbox.ts` for engines and temporary profiles, `fake-github-account.ts` for a GitHub CLI and its account, `fake-gh-executable.ts` for a program that stands in for `gh`, `skill-fixtures.ts` for original, revised and locally modified Skills, `folder-files.ts` for folder contents and links, and `fs-mocks.ts` to make the filesystem fail or change partway through.
- `src/renderer/src/testing/` — mount the app with `render-loadout.ts` and wait for visible changes with `loadout-queries.ts`. Steps that several test files share for one page are in a file named after it, such as `tool-page.ts`.

## UI review

For changes to kept-mounted views, delay bridge responses in renderer tests as in `AppShell.test.ts`. Trigger another refresh or a user action before releasing the read. Check the final visible choices and recovery after failure.

To delay a bridge read in hidden Electron, use a main-process fixture preloaded with `-r` to wrap `contents.ipc.handle` on `web-contents-created`. Loadout registers handlers on each window's WebContents, so `ipcMain.handle` misses those calls.

For layout, zoom, keyboard focus or native chrome changes, the reviewer coordinating the review should verify uncertain behaviour in hidden Electron. Exercise the affected window size and zoom with realistic content. Measure bounds and compare `scrollWidth` with `clientWidth` on both the container and its rows. Use [native screenshots](screenshots.md) for controls outside the DOM. Turn reproducible failures into regression tests.

With a toast or tooltip open, use `click({ trial: true })` to check that the intended action receives pointer events at the affected zoom. For keyboard actions, hold the response open and use `toBeFocused()` during the wait and after the action returns or its replacement takes focus.

For follow-up reviews, pass along the checked revision, any uncommitted changes, commands and results. Target the changed behaviour and unresolved risks. Repeat wider checks when the evidence is stale or the change affects other areas.
