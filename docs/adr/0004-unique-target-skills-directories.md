# Unique Skills Directories Across Targets

Every **Target** in **loadout**—both built-in AI tool presets and user-added custom **Targets**—must own a distinct normalized skills directory; two separately listed **Targets** can never share the same path. **OpenAI Codex** remains a built-in **Target** targeting `~/.agents/skills` (its primary, non-deprecated global location), and the UI surfaces a clear notice that other `.agents/skills`-compatible AI tools (Cursor, GitHub Copilot, Gemini CLI, Devin/Windsurf, OpenCode) also read that folder.

## Considered Options

- **Dedicated "Shared (`.agents/skills`)" Target**: Rejected for v1 because non-technical users look for the AI tool name they recognize ("OpenAI Codex"), and folding other tools into a shared folder prevents users from choosing different **Skills** per tool.
- **OpenAI Codex targeting `~/.codex/skills`**: Rejected because OpenAI has deprecated `~/.codex/skills` in favor of `~/.agents/skills`, making it a fragile default.
- **Allowing multiple Targets to point at the same folder**: Rejected because independent enable/disable toggles and Skill installations on two **Targets** sharing one directory would silently overwrite or conflict with each other.

## Consequences

- Adding a custom **Target** whose normalized path matches any existing built-in or custom **Target**'s skills directory must be blocked with a message naming the existing **Target** that owns that folder.
- Users who enable both **OpenAI Codex** and another `.agents/skills`-reading **Target** (such as Gemini CLI) should be told in the **Targets** UI that Skills installed to OpenAI Codex's `~/.agents/skills` folder are also visible to those other tools.
