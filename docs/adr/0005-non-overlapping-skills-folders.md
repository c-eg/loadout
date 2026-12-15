# Non-Overlapping Skills Folders

Every **Target**, whether a **Built-in Target** or a **Custom Target**, must have a **Skills Folder** that is not the same as, inside, or containing any other **Target**'s **Skills Folder** or Loadout's own data folder, which holds the **Library**. **OpenAI Codex** remains a **Built-in Target** using `~/.agents/skills` (its primary, non-deprecated global location), and the UI notes that the other **AI Tools** that read that folder (Cursor, GitHub Copilot, Gemini CLI, Devin/Windsurf, OpenCode) see the same **Skills**.

## Considered Options

- **Only block identical folders** (the earlier ADR-0004 rule): Dropped because nesting is just as unsafe. Skills Loadout places into an inner **Target** sit two levels deep in the outer **Target**, so **AI Tools** that only look one level deep never see them. The inner **Target**'s folder can also collide with a **Skill** of the same name installed into the outer **Target**. And a **Target** inside a **Skill**'s own folder breaks that **Skill**.
- **Allow overlap and hide other Targets' folders from scans**: Rejected because every scan, cleanup and install feature would have to remember the exception, and the inner **Skills** would still be invisible to the outer **AI Tool**.
- **Allow multiple Targets to point at the same folder**: Rejected because independent enable/disable toggles and **Skill** installations on two **Targets** sharing one folder would silently overwrite or conflict with each other.
- **Dedicated "Shared (`.agents/skills`)" Target**: Rejected for v1 because non-technical users look for the **AI Tool** name they recognize ("OpenAI Codex"), and folding other tools into a shared folder prevents users from choosing different **Skills** per tool.
- **OpenAI Codex using `~/.codex/skills`**: Rejected because OpenAI has deprecated `~/.codex/skills` in favor of `~/.agents/skills`, making it a fragile default.

## Consequences

- **Custom Targets** are deferred past v1 (#5). Until they return, the rule binds **Built-in Targets**, which can only clash through environment variables (handled as ADR-0006 describes).
- Adding a **Custom Target** whose **Skills Folder** matches, sits inside, or contains another **Target**'s **Skills Folder** is blocked, with a message naming that **Target**. Folders are compared by their real location, so links, letter case on Windows and macOS, and trailing separators cannot get around the rule.
- The rule covers every **Built-in Target**, detected or not. Because every default **Built-in Target** lives under the home folder, the home folder and the system drive root are blocked as a side effect, with no separate rule.
- Overlaps can still appear after a **Target** was added, for example when an environment variable moves a **Built-in Target**'s folder. Loadout does not pick a winner. It pauses both **Targets**, explains the clash, and leaves the fix to the user (ADR-0006).
