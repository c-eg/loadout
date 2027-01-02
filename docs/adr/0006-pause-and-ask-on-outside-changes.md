# Pause and Ask When Outside Changes Break Normal Operation

When something changed outside Loadout stops it from working normally, Loadout never picks a winner or quietly repairs it. One example is an environment variable that makes two **Targets** share a **Skills Folder**. Loadout instead pauses everything affected, writing nothing into the **Skills Folders** involved. It then explains what happened in plain words and leaves the resolution to the user. This extends the spec's rule that Loadout never overwrites a **Target**'s content without explicit confirmation.

## Considered Options

- **Give one Target priority in a folder clash**. Loadout cannot know which **Target** the user cares about, and a wrong guess silently changes where **Skills** go.
- **Carry on until the user notices**: Rejected because two **Targets** writing into one **Skills Folder** overwrite each other's managed copies.

## Consequences

- Loadout checks for [overlapping **Skills Folders**](0005-non-overlapping-skills-folders.md) even when an environment variable or folder link changes where an **AI Tool** looks for **Skills**.
- How Loadout replaces files without losing anyone's edits is in [ADR-0020](0020-save-the-library-before-deleting-old-files.md).
- If the **Library**'s own files were changed outside Loadout, it doesn't copy them to any **Target**.
- A copy that can't be brought up to date, such as in a locked folder, stays as it was while the others catch up. The notification doesn't say which or why, because Loadout tries again by itself at every look. Locked copies go last and share a few seconds, because Windows takes that long to give up on each.
- None of that stops the **Library** from opening, because the user needs it to turn the **AI Tool** off.
- Turning an **AI Tool** on again brings all of its copies up to date or none, because the choice is undone if that fails. Only a **Skill** its drive can't store is left out.
- Loadout refuses a **Skill** with files a drive can't tell apart, such as `Docs` and `docs`, because its copies would look **Modified** from the start. An update like that doesn't hold up the others and is offered again after each check, because turning the **Skill** off in one **AI Tool** can be enough.
- A paused **Target** resumes by itself once the outside cause is gone (after restarting Loadout if the cause was an environment variable, since OS processes read environment variables at launch). The user is never forced to act inside Loadout to undo a change they made elsewhere.
