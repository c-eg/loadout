# Test data for `pnpm dev`

Run `pnpm dev` from the checkout. The Library opens with 24 Skills from five repositories, three AI tools turned on and five updates. Quit and run it again to reset everything. Each run has a temporary profile, home, AI tool folders, local GitHub and fake GitHub CLI. The built-in examples work offline. Unknown repositories stay local too.

[dev-data.spec.ts](../../e2e/dev-data.spec.ts) exercises these flows. For a checkout’s own `.loadout-dev/repositories.json`, use `pnpm dev --fixture`. This older fixture mode can fetch other public repositories anonymously. For a persistent development profile, run `pnpm build` and `pnpm start`. Only preview honours the developer’s `LOADOUT_REAL_TARGETS=1` opt-in.

Use a launch name before or after `--watch`. For example, `pnpm dev --watch offline` and `pnpm dev -- offline` both open the offline state. Put Electron arguments after the state and a second separator, as in `pnpm dev offline -- --disable-gpu`.

## Launches

| Command                             | Opens                                                                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev` or `pnpm dev everything` | Open **All Skills**, **Updates**, an AI tool or **Settings**.                                                                                                             |
| `pnpm dev first-launch`             | Choose from six tools, then **Next** and enter `acme/examples`. Choose **Skip** on both questions to see the empty Library.                                               |
| `pnpm dev no-tools`                 | Setup finds no tools. Choose **Next**, then **Skip** to open the empty Library.                                                                                           |
| `pnpm dev paused-tools`             | **Settings → AI tools** explains why Claude Code and OpenCode share a folder. **Updates** is up to date.                                                                  |
| `pnpm dev offline`                  | **Updates → Check now**, **Add Skills** and **Settings → Connect GitHub CLI** all show a connection failure.                                                              |
| `pnpm dev damaged`                  | Choose **Open folder** in the Library warning. Replace the damaged `library.json` with a copy of `library.json.backup` and return to Loadout to see the repaired Library. |

## Library

| To see                                        | Go to                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------- |
| Which Skills an AI tool should get            | **Cursor**                                                                |
| An AI tool's own versions, and Undo           | **Cursor → Every Skill → Continue**                                       |
| Switches, filters and turning off every Skill | **Claude Code**, expand a repository or change **All** to **On**          |
| Filter by local changes                       | **All Skills → All** and choose **Modified** or **Added outside Loadout** |
| A modified copy, with and without an update   | `code-review` and `onboarding`                                            |
| A deleted copy, which counts as off           | `handover`                                                                |
| A copy in a tool that is off                  | `newsletter`                                                              |
| A Skill added outside Loadout                 | `team-voice`, in two AI tools. `scratch-notes` has no details             |
| Updates, with and without modified copies     | **Updates**, then **Update all…**                                         |
| Update progress                               | **Updates → Update** beside `api-contracts`                               |
| A check that finds `retrospective`            | **Updates**, then **Check now**                                           |
| A Skill Loadout couldn't check                | `query-review`                                                            |

## Add Skills

Choose **Add Skills**, enter a repository and choose **Find Skills**.

| Repository       | What happens                                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acme/examples`  | Expand **6 files** beside `budget-tracker` for folders and two labelled scripts. Select all Skills and tools to see four conflicts and one skipped folder. |
| `acme/choices`   | Two folders with one name, a name the Library has, and an unusable folder                                                                                  |
| `acme/slow`      | Progress. Leave the Library to see it in the top bar                                                                                                       |
| `acme/flaky`     | Fails to install once, even with GitHub CLI connected. Choose **Try again**, then **Add 1 Skill**.                                                         |
| `acme/private`   | Choose **Set up in Settings → Connect GitHub CLI**, then **Library** to find `salary-bands` as @octocat.                                                   |
| `acme/limited`   | GitHub's rate limit, for a minute. It holds up **Updates** too                                                                                             |
| `acme/offline`   | No connection                                                                                                                                              |
| `acme/empty`     | No `SKILL.md`                                                                                                                                              |
| `acme/unusable`  | Only folders Loadout can't use                                                                                                                             |
| `acme/huge`      | Too many files                                                                                                                                             |
| `acme/dev-tools` | Nothing new                                                                                                                                                |

## Settings

Turning off **Claude Code** asks what happens to its Skills. **Start Loadout with Windows** fails on purpose, which shows how a setting that can't be saved looks. Links to GitHub are off too.

## Add a flow

1. Choose the fixture that owns the state.
   - **A repository to add** goes in `addableRepositories` in [repositories.ts](../../scripts/dev-data/repositories.ts). Its `trouble` picks how GitHub misbehaves. Handle new failure modes in [dev-sandbox.mjs](../../scripts/dev-sandbox.mjs).
   - **Something in the Library** goes in `useEverything` in [seed.ts](../../scripts/dev-data/seed.ts), through the Core Engine.
   - **A state that can't share a Library with the rest** gets its own entry in `states`. Its name becomes the launch, as in `pnpm dev first-launch`.
2. Reach it in [dev-data.spec.ts](../../e2e/dev-data.spec.ts), then run `pnpm build` and `pnpm exec playwright test e2e/dev-data.spec.ts`. It stays hidden.
3. Add its row above.
