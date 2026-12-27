---
name: loadout-ui-review
description: Review a changed Loadout UI flow in hidden Electron with Playwright. Use for focused behavioural checks of layout, zoom, keyboard and pointer access, or state during delayed responses and rapid interaction.
---

# Loadout UI review

Identify the affected user action, the state that could break and the visible result that would prove it works. Read [UI review](../../../docs/agents/testing.md#ui-review) and the nearest existing Electron test. Record the revision and local changes under review.

## Run the changed flow

From the repo root with Node 24 and dependencies installed, run `node --eval "require('electron')"` then `pnpm build` after source changes. See [build and headless guidance](../../../docs/agents/build-and-ci.md). Keep background consoles hidden.

Run the [Library example](scripts/library.mjs) with `node .agents/skills/loadout-ui-review/scripts/library.mjs`. It checks the search and its results during and after a delayed update check. Add `--short` for a 640×480 window at 200%, where a notification has the least room. Compare against the review base before attributing a failure to a change. A failed checkpoint exits nonzero.

To test the probes themselves, run `node .agents/skills/loadout-ui-review/scripts/verify.mjs`. Its [controlled faults](scripts/verify.mjs) should be detected and clear when the injected styles are removed.

For another flow, pipe an ES module like this to `node --input-type=module` from the root. Use [review.mjs](scripts/review.mjs) and the [shared UI drivers](../../../e2e/loadout-ui.ts) to reach the actual changed state.

```js
import {
  review,
  ui,
} from "./.agents/skills/loadout-ui-review/scripts/review.mjs";

await review(
  { width: 640, height: 480, zoom: 200 },
  async ({ page, checkpoint }) => {
    await ui.openSettings(page);
    const group = page
      .getByRole("region", { name: "Appearance" })
      .getByRole("radiogroup");
    const dark = group.getByRole("radio", { name: "Dark" });
    await dark.scrollIntoViewIfNeeded();
    await dark.press("Space");
    await checkpoint("Appearance", {
      boxes: { main: page.getByRole("main"), group },
      focus: dark,
      ring: dark.locator("+ span"),
      pointer: dark,
    });
  }
);
```

- `review` uses [withCaptureSession](../../../scripts/capture-screenshots.mjs), offscreen Electron, a temporary home and profile, local GitHub and a fake GitHub CLI signed in as @octocat. Seed AI tool directories under `setupSandbox`’s `homeDir`. Use `github.publish` with [skills](../../../src/core/testing/skill-fixtures.ts) and install through the UI. After changing fixture files call `ui.regainFocus(page)`.
- Use `connected: true` for a GitHub CLI connection. Change what the CLI answers with `gh.set`. During review, `await desktopCalls()` returns intercepted browser, folder, clipboard write and install confirmation calls. Clipboard content is omitted. Teardown chooses “Leave anyway” during active installs. Keep real accounts and system settings out of scenarios.
- Compare the reported conditions with a normal window. Try 640×480 for sticky UI, zoom around a wrapping threshold or up to 500% for reflow. Choose `theme: "light"` or `"dark"` and try `forcedColors: "active"` for indicators. Motion starts reduced. Check actual viewport and media state. Offscreen DPR can ignore `scaleFactor`, so verify it before claiming DPI coverage.
- Wait for distinguishing content. Give `checkpoint` named `boxes` for the container and affected rows. It flags horizontal overflow above 1 CSS pixel, even below the fold. Pass the returned boxes as `previous` to record position and size changes. Assert the dimension that should stay stable and account for scrolling and intentional reflow.
- Tab to the control. Pass its locator as `focus` and the element drawing its outline as `ring` if different. Pass an enabled `pointer` target for a trial click and `avoid: { toast, footer }` for visible obstacles. Check during the wait and after completion or focus transfer.
- Inspect the numbered viewport PNG and JSON in the printed temp directory. Center hits and outline bounds can miss partial coverage or poor contrast. Trial clicks can move the pointer and scroll, affecting subsequent measurements. Use the pre-click capture for overlap. See [screenshots](../../../docs/agents/screenshots.md) for native chrome.

## Timing and findings

For a slow GitHub response, follow the example's `gate()` and release in `finally`. Wait for the pending UI, issue the second input without waiting for completion, then assert the latest choice after a visible completion marker. For stale bridge reads, follow [LibraryLoading.test.ts](../../../src/renderer/src/library/LibraryLoading.test.ts) to resolve an older read last and exercise failure and retry.

For Electron IPC delays, `review()` cannot preload handlers. Use a dedicated Playwright test with [createElectronSandbox](../../../e2e/electron.ts) and `sandbox.launch({ env, preloads })` as in the [installation test](../../../e2e/accessibility-add-skills.spec.ts). Use its fake GitHub environment and load [hold-install.cjs](../../../e2e/hold-install.cjs) with `-r` for per-window IPC. That launcher needs its own desktop stubs.

Report steps, expected and observed behaviour, measurements, evidence paths and coverage gaps. Reproduce without injected CSS. When fixes or tests are in scope, pin the failure in the renderer for state ordering or [Electron](../../../e2e/visual-accessibility-zoom.spec.ts) for geometry and input. Verify it fails first and passes after the fix. Keep temporary evidence out of Git.
