# Loadout

Loadout manages reusable AI skills—installing them from remote repositories into each AI tool's configuration directories, tracking installed versions, and keeping them up to date.

## Language

**Skill**:
A self-contained, reusable directory of instructions and optional supporting files (defined by a `SKILL.md` entry point) that teaches an AI tool a specific workflow or capability.
_Avoid_: Prompt, rule, plugin, extension

**Target**:
A configured local folder—either a built-in AI tool preset or a user-added custom folder—that can be enabled or disabled to receive **Skills** from the **Library**.
_Avoid_: Provider, agent, client, destination

**Source**:
A remote repository—optionally scoped to a specific branch, tag, or subfolder—from which loadout discovers and downloads one or more **Skills**.
_Avoid_: Registry, remote, upstream

**Library**:
Loadout's central local collection of downloaded **Skills** and their **Source** metadata, from which managed copies are placed into **Targets**.
_Avoid_: Store, cache, vault

**Unmanaged Skill**:
A **Skill** directory found on disk inside a **Target** that was not installed through loadout and is not tracked in the **Library**.
_Avoid_: Untracked skill, external skill, orphan skill, local skill
