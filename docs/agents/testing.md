# Testing Seams

These are the pre-agreed seams for `/tdd`.

Test external behavior through public boundaries against real temporary directories, faking only true external boundaries (local HTTP fake GitHub, secret store, file manager).

1. **Core Engine** (`src/core/**/*.test.ts`, Vitest): drive `CoreEngine` via `useCoreSandbox()` on real temp folders with faked external boundaries.
2. **Renderer** (`src/renderer/**/*.test.ts`, Vitest + Vue Testing Library): mount `App` via `renderLoadout(sandbox.launchEngine())`; inject faults by spreading the engine and overriding one method. Before asserting on disk, wait for the visible outcome that marks the change as landed: a switch reaching its new state (`waitForSwitch`), a Drift notice leaving, or a Managed Skill row appearing (`findManagedSkillRow`).
3. **Electron smoke** (`e2e/smoke.spec.ts`, Playwright): boot built `out/` against temp `userData` and fake GitHub to verify preload/IPC wiring. Drive the UI with `e2e/loadout-ui.ts`, shared with `scripts/capture-screenshots.mjs`. Screens stay mounted and look at the disk again on window focus or a change on another screen, not on every switch between them, so after changing files on disk call `regainFocus` before expecting the change on screen.
4. **Main process IPC** (`src/main/**/*.test.ts`, Vitest): invoke `registerLoadoutBridgeHandlers` directly against a stub `WebContents`, with `electron` mocked so the preload's `window.loadout` calls round-trip to it, to verify channel wiring and `senderFrame` checks.

Reuse helpers in `src/core/testing/` and `src/renderer/src/testing/` before adding new ones.
