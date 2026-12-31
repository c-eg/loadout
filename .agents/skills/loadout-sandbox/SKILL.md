---
name: loadout-sandbox
description: Sandbox for Loadout with sample Skills and fake GitHub. Use to show someone the app's UI flows, or to reproduce a bug in an isolated state with exact Skill counts.
---

# Loadout Sandbox

## Show the UI flows

`pnpm dev` always opens test data. Give the user that command and the rows of [dev-data.md](../../../docs/agents/dev-data.md) that match what they asked to see. It lists every launch and where to click.

That is the whole job when the flow is listed. The data is already covered by a test, so the app needs no build, launch or code reading first. For a flow that isn't listed, follow [Add a flow](../../../docs/agents/dev-data.md#add-a-flow).

## Reproduce an exact state

For chosen Skill counts, a state that survives restarts, or hidden verification. Run from this checkout with Node 24 and the repo dependencies installed. Run `pnpm build` before seeding and after app changes. See [build and profile isolation](../../../docs/agents/build-and-ci.md) and [test fixtures](../../../docs/agents/testing.md).

```sh
node .agents/skills/loadout-sandbox/scripts/sandbox.mjs create library --count 30 --codex 10
```

Choose the arguments after `create` to match the reproduction. Counts below are defaults except for the optional `--codex` example above.

| Arguments                         | State on launch                                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `fresh`                           | Empty Library and no detected tools. Try adding `acme/examples` for a first install.                                                        |
| `library --count 30`              | Claude Code enabled after adding the Skills, with no active copies. Add `--codex N` to enable Codex with N same-name Unmanaged Skills.      |
| `matching --count 10`             | Each Library name also appears as an Unmanaged Skill in both Claude Code and Codex.                                                         |
| `mixed --count 3`                 | Claude Code copies 1, 2 and 3 are Synced, Modified and Missing. Extra copies are Synced.                                                    |
| `updates --count 40 --pending 40` | Long repository and Skill names, Synced Claude Code copies and pending updates. Omit `--pending` to offer updates for the whole collection. |
| `review --count 39`               | Opens Add Skills on `acme/examples` with a Keep or Replace question for each existing Claude Code folder. None is answered.                 |

Use 1–500 Skills (at least 3 for mixed and 2 for review). Keep Codex and pending counts within the collection size.

`create` prints the path and cleanup command before seeding, then verifies the state in a second hidden Electron launch. Report the observed counts, path and exact commands. The commands work from any directory using the same OS temp folder (PowerShell on Windows). Leave a requested manual sandbox available.

- Give the user `open ID` for a visible relaunch. Keep its terminal running until Loadout quits. It restores the same home, tool folders, profile and local GitHub revisions. Connecting to GitHub CLI, external links and Windows startup are disabled. Launching with just a profile flag loses that isolation.
- Use `verify ID` for automation. It checks the original scenario and whether the renderer follows Electron's theme. Manual changes can make verification fail. Startup update checks can briefly disable Check now. Both launch commands refuse symlinks and junctions inside the sandbox.
- Quit Loadout before verifying or cleaning. Run `clean ID` after disposable checks. After interruption, retry once the launcher and Electron have exited. If creation or deletion was interrupted, use the printed cleanup command and create a new sandbox.
