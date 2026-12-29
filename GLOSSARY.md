# Loadout

Loadout manages reusable AI skills—installing them from remote repositories into the folders each AI tool reads them from, tracking installed versions, and keeping them up to date.

## Language

### Updates

**App Update**:
A new version of Loadout itself. A **Managed Skill** can have a separate update from its **Source**.
_Avoid_: Update (when ambiguous), self-update

**Pending App Update**:
A downloaded **App Update** awaiting the user's explicit approval to restart Loadout and install it.
_Avoid_: Scheduled update, queued update

**Skill Update Check**:
A manual or scheduled check of the **Managed Skills** in the **Library** for changes at their **Sources**.
_Avoid_: Update check (when ambiguous), Library refresh

### Window behaviour

**Minimise to tray**:
A Windows preference that lets Loadout leave the main taskbar when minimised and stay available from the system tray. Scheduled **Skill Update Checks** continue while the window is hidden.
_Avoid_: Close to tray, quit

**Close to tray**:
A Windows preference that keeps Loadout running in the system tray when the user closes its window. It is independent of **Minimise to tray**.
_Avoid_: Minimise to tray, quit

**Start Loadout with Windows**:
A preference that launches Loadout in the system tray at Windows sign-in without opening its main window. It works even when **Minimise to tray** and **Close to tray** are both off.
_Avoid_: Start minimised, start at boot

### Profiles

**Default packaged profile**:
The current user's **Library**, preferences, **Target** settings, tracking records and **GitHub CLI connection** when running installed Loadout without a custom profile. It is separate from the **Development profile** and from copies of **Skills** in **Targets**.
_Avoid_: Installation folder, default Library

**Development profile**

The **Library**, preferences, **Target** settings and **GitHub CLI connection** shared by development and preview launches. Packaged Loadout keeps a separate profile, as does a checkout's own test data.

**Sandboxed Skills Folder**

A **Skills Folder** in the development sandbox where Loadout places copies for a detected **AI Tool** by default. Developers can opt in to the **AI Tool**'s real folder for a launch.

### GitHub

**GitHub CLI connection**:
A profile's opt-in link to one GitHub account signed in through the local GitHub CLI, used to read private **Sources** and raise GitHub's request limit without storing credentials in Loadout. Disconnecting clears the link in Loadout without signing out of the GitHub CLI.
_Avoid_: GitHub sign-in, GitHub account, Sign out

### Skills

**Skill**:
A self-contained, reusable directory of instructions and optional supporting files (defined by a `SKILL.md` entry point) that teaches an **AI Tool** a specific workflow or capability.
_Avoid_: Prompt, rule, plugin, extension

**Source**:
A remote repository—or a folder within it—from which Loadout discovers and installs one or more **Skills**. Each **Managed Skill** records the exact repository and folder it came from as its **Source**.
_Avoid_: Registry, remote, upstream

**Library**:
Loadout's central local collection of **Managed Skills** and their **Source** metadata, from which managed copies are placed into **Targets**.
_Avoid_: Store, cache, vault

**Managed Skill**:
A **Skill** installed in the **Library** and tracked by Loadout, whether active in one or more **Targets** or kept only in the **Library**.
_Avoid_: Installed skill, tracked skill, library skill

**Unmanaged Skill**:
A **Skill** found in a **Target**'s **Skills Folder** that the **Library** does not track, including a modified copy the user chose to keep. A subfolder without a `SKILL.md` is not a **Skill**, so it is never an **Unmanaged Skill**. Loadout's interface says **Added outside Loadout**.
_Avoid_: Untracked skill, external skill, orphan skill, local skill

**Own Version**:
An **Unmanaged Skill** whose name is the one a **Skill** in the **Library**, or being added to it, would use in the same **Target**. Both can't be there, so Loadout leaves it alone until the user chooses to replace it. Loadout's interface says the **AI Tool** has **its own version**, or **its own** followed by the **Skill**'s name.
_Avoid_: Duplicate, existing copy

### AI Tools and Targets

**AI Tool**:
An application, such as Claude Code or Cursor, that reads **Skills** from one or more **Skills Folders**. Loadout manages **Skills** for the **AI Tools** the user chooses. Loadout's interface may say "tools" where it can't mean anything else.
_Avoid_: Tool, provider, agent, client, harness, Target (in user-facing language)

**Target**:
A uniquely named place that can be enabled or disabled to receive **Skills** from the **Library**, defined by exactly one **Skills Folder**. Every **Target** is either a **Built-in Target** or a **Custom Target**.
_Avoid_: Provider, destination

**Built-in Target**:
A **Target** Loadout provides for one **AI Tool**, available only when that **AI Tool** is detected on this computer.
_Avoid_: Tool target, default target

**Custom Target**:
A **Target** the user adds by naming any folder as its **Skills Folder**.
_Avoid_: Custom folder, user target, local target

**Skills Folder**:
A local folder that holds **Skills**, one per subfolder. No two **Targets** may have the same or overlapping **Skills Folders**.
_Avoid_: Skills directory, skills dir, path

**Synced**:
A **Managed Skill**'s copy in an enabled **Target** whose files, and which of them can run, still match what Loadout placed there. OS metadata files such as `.DS_Store` and `Thumbs.db` don't count.
_Avoid_: Clean, up to date

**Modified**:
A **Managed Skill**'s copy in an enabled **Target** whose files were changed outside Loadout. Loadout never overwrites or deletes a **Modified** copy unless the user explicitly chooses to. Loadout's interface says **Modified outside Loadout**.
_Avoid_: Dirty, changed

**Missing**:
A **Managed Skill**'s copy in an enabled **Target** that was deleted outside Loadout while Loadout still records the **Skill** as active there. It counts as off, because the **AI Tool** can't use it.
_Avoid_: Deleted, removed

**Drift**:
A **Managed Skill**'s copy in an enabled **Target** becoming **Modified** or **Missing** because of changes made outside Loadout. Each copy's state is still **Modified** or **Missing**.
_Avoid_: Desync, out of sync, diverged

**Paused Target**:
A **Target** Loadout temporarily stops writing to because an outside change broke a rule (such as an environment variable or folder link making two **Targets** share or overlap **Skills Folders**). A **Paused Target** cannot be enabled, keeps its saved enabled choice, and resumes automatically once the outside cause is gone.
_Avoid_: Blocked target, errored target, disabled target
