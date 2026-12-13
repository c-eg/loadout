# Identify and Place Skills by `SKILL.md` Name

Every **Managed Skill** in the **Library** is identified uniquely by the `name` declared in its `SKILL.md` frontmatter, and loadout always places it under that `name` in the **Library** and in each active **Target**'s **Skills Folder** without ever rewriting `SKILL.md`. Because local placement always produces a spec-compliant `<name>/SKILL.md` directory, loadout does not require a **Skill**'s remote subfolder name inside a GitHub **Source** to match its `SKILL.md` `name`.

## Considered Options

- **Require remote subfolder names to match `SKILL.md`'s `name`**: Rejected because community repositories legitimately use wrapper or numbered folders (such as `packages/foo/skill/SKILL.md`, `01-foo/SKILL.md`, or `my_skill/SKILL.md` declaring `name: my-skill`) as well as repository-root `SKILL.md` files whose repository name differs from the **Skill** name. Enforcing folder-name equality remotely rejects usable **Skills** even though loadout's local copy into `<Target>/<name>/` already satisfies strict **AI Tools** (such as VS Code / GitHub Copilot) and the `agentskills.io` specification.
- **Rewrite `SKILL.md` or suffix folder names on cross-Source name conflicts**: Rejected because mutating `SKILL.md` breaks content-hash drift detection, confuses users about which **Skill** they are invoking in their **AI Tools**, and blurs replacing a **Skill** with updating it. When another **Source** declares a `name` already in the **Library**, loadout blocks the install and instructs the user to remove the existing **Managed Skill** first.

## Consequences

- `SKILL.md`'s `name` is still validated for allowed characters, length, and Windows reserved folder names so every local placement path is safe and portable.
- Multiple folders inside the same **Source** may declare the same `name` (either across paths such as `stable/pdf-tools` and `experimental/pdf-tools`, or from differing folder names); the picker groups them under that **Skill** name so the user can choose at most one, and the **Library** enforces uniqueness on install.
- Future contributors should not re-add remote subfolder-name equality checks to the **Skill** inspector based on the `agentskills.io` directory-name rule, which loadout satisfies at placement time in the **Library** and **Targets**.
