---
name: loadout-sandbox
description: Create, verify, reopen or remove isolated Loadout desktop states for manual testing, prototyping and bug reproduction with local Skills and fake GitHub.
---

# Loadout Sandbox

Run from this checkout with Node 24 and the repo dependencies installed. Run `pnpm build` before seeding and after app changes. See [build and profile isolation](../../../docs/agents/build-and-ci.md) and [test fixtures](../../../docs/agents/testing.md).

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
| `review --count 39`               | Opens the replacement choices for existing Claude Code folders in `acme/examples`. Nothing is selected for overwrite.                       |

Use 1–500 Skills (at least 3 for mixed and 2 for review). Keep Codex and pending counts within the collection size.

`create` seeds a new temporary home and profile, restarts hidden Electron and checks the result. Report the observed counts, sandbox path and exact printed commands. Leave a requested manual sandbox available. For a disposable check, run the printed `clean ID` after testing.

- Give the user `open ID` for a visible relaunch. Keep its terminal running until Loadout quits. It restores the same home, tool folders, profile and local GitHub revisions. Sign-in, external links and Windows startup are disabled. Launching with just a profile flag loses that isolation.
- Use `verify ID` for automation. It compares the persisted state with the original scenario in hidden Electron. Manual changes can make verification fail. Create another sandbox for a reset.
- Quit Loadout before verifying or cleaning. Use the same checkout and the printed ID. Cleanup checks ownership and refuses an in-use sandbox.
