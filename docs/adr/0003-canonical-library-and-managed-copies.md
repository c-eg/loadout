# Canonical Library with One-Way Managed Copies

**loadout** maintains a central **Library** of downloaded **Skills** in its app data directory and installs them by **copying** each **Skill** directory into every selected **Target** (`Source → Library → Targets`), rather than using symlinks or directory junctions. Data flow is strictly one-way: local edits inside a **Target** are never synced back to the **Library**, other **Targets**, or the upstream **Source**.

## Considered Options

- **Symlinks / Windows NTFS Directory Junctions**: Rejected because NTFS symlinks require Administrator elevation or Windows Developer Mode (unacceptable for non-technical users), and symlink/junction traversal is undocumented across several major AI tools (Cursor/Grok Build, VS Code/Copilot, Antigravity, Windsurf/Devin).
- **Direct install to Targets (no central Library)**: Rejected because a central **Library** lets users enable an already-downloaded **Skill** on a new **Target** offline, keeps a clean reference copy for detecting local drift before overwriting, and cleanly separates "installed in loadout" from "active in a specific Target."

## Consequences

- Bulletproof cross-platform reliability across Windows, macOS, and Linux with zero elevated privileges.
- Users who want to customize a **Skill** and keep it synced across **Targets** should fork or create their own GitHub **Source** and track it in **loadout**.
- Copies should be written atomically (stage then replace) to avoid leaving half-written **Skills** in a **Target** folder, and duplicate disk usage is negligible because skills are small text-heavy folders.
