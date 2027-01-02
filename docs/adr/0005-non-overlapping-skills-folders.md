# Non-Overlapping Skills Folders

Loadout provides one **Target** for each supported **AI Tool**. Its **Skills Folder** must never coincide with, contain or sit inside another **Target**'s **Skills Folder** or Loadout's own data folder, which holds the **Library**.

The **Target** for **OpenAI Codex** uses `~/.agents/skills`. The UI explains that other **AI Tools** that read this folder (Cursor, GitHub Copilot, Gemini CLI, Devin/Windsurf, OpenCode) see the same **Skills**.

## Considered Options

- **Let users add or edit arbitrary folders as Targets** ([#5](https://github.com/c-eg/loadout/issues/5), [#16](https://github.com/c-eg/loadout/issues/16)). Supporting tools this way would require rules for conflicting names, missing folders and copies left behind when a folder changes. Adding support for individual **AI Tools** keeps those choices out of the user's way.
- **Only block identical folders** (the earlier ADR-0004 rule): Dropped because nesting is just as unsafe. Skills Loadout places into an inner **Target** sit two levels deep in the outer **Target**, so **AI Tools** that only look one level deep never see them. The inner **Target**'s folder can also collide with a **Skill** of the same name installed into the outer **Target**. And a **Target** inside a **Skill**'s own folder breaks that **Skill**.
- **Allow overlap and hide other Targets' folders from scans**: Rejected because every scan, cleanup and install feature would have to remember the exception, and the inner **Skills** would still be invisible to the outer **AI Tool**.
- **Allow multiple Targets to point at the same folder**: Rejected because independent enable/disable toggles and **Skill** installations on two **Targets** sharing one folder would silently overwrite or conflict with each other.
- **Dedicated "Shared (`.agents/skills`)" Target**: Rejected for v1 because non-technical users look for the **AI Tool** name they recognize ("OpenAI Codex"), and folding other tools into a shared folder prevents users from choosing different **Skills** per tool.
- **OpenAI Codex using `~/.codex/skills`**: Rejected because OpenAI has deprecated `~/.codex/skills` in favor of `~/.agents/skills`, making it a fragile default.

## Consequences

- Loadout checks every **Target**, even if it hasn't detected the **AI Tool**. It compares real folder locations so that links, differences in letter case on Windows and macOS, and trailing separators cannot hide an overlap.
- An environment variable or a folder link can make **Skills Folders** overlap. Loadout pauses all affected **Targets**, explains the clash and leaves the fix to the user ([ADR-0006](0006-pause-and-ask-on-outside-changes.md)).
