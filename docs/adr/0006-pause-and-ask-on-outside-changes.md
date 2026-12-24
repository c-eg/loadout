# Pause and Ask When Outside Changes Break Normal Operation

When something changed outside Loadout stops it from working normally, Loadout never picks a winner or quietly repairs it. One example is an environment variable that makes two **Targets** share a **Skills Folder**. Loadout instead pauses everything affected, writing nothing into the **Skills Folders** involved. It then explains what happened in plain words and leaves the resolution to the user. This extends the spec's rule that Loadout never overwrites a **Target**'s content without explicit confirmation.

## Considered Options

- **Resolve automatically with fixed rules**, such as "the **Built-in Target** wins a folder clash": Rejected because Loadout cannot know which **Target** the user cares about, and a wrong guess silently changes where **Skills** go.
- **Carry on until the user notices**: Rejected because two **Targets** writing into one **Skills Folder** overwrite each other's managed copies.

## Consequences

- The first use is detecting **Built-in Targets** whose **Skills Folders** clash because of environment variables.
- Agreeing to replace or delete an **Unmanaged Skill** or a **Modified** copy covers the folder as it was when the user was asked. Loadout compares it again as it moves it aside, and puts it back and asks again if anything in it changed. It compares contents, because a file can change and keep its size and time. If a **Library** copy takes the folder's place, a newer version arriving in the **Library** asks again too.
- Saving the **Library**'s record is what makes a change. Loadout checks every folder it moved aside right before that, because a program with a file open there can still save to it, and puts them all back if one differs. After that nothing goes back. The old files are deleted one at a time, and Loadout looks at each once more when it is gone from its folder. If something was saved at that moment, that file stays, and a notification says where. If that folder still holds a **Skill**, it is listed as an **Unmanaged Skill** too, so the user can open or delete it here. `SKILL.md` goes last, so what is left of an **Unmanaged Skill** can still be deleted. The only save Loadout can't keep is one to a file that is already deleted. If putting a save back fails, such as on a full drive, Loadout says it is lost.
- Putting the old folder back after the record was saved was tried and dropped. It needed the record saved a second time, and if that failed, Loadout would have managed a folder it never placed.
- If the **Library**'s own files were changed outside Loadout, it doesn't copy them to any **Target**.
- Loadout refuses a **Skill** with files the drive can't store under their own names, such as `Docs` and `docs` where letter case doesn't matter. Its copies would look **Modified** from the start. An update like that is listed with the **Sources** Loadout couldn't check, and the others go ahead. After another check it is offered again, because turning the **Skill** off in one **AI Tool** can be enough. A **Target** that comes back on such a drive keeps the version it had.
- If placing several copies fails partway, Loadout takes back only those still exactly as it placed them. Anything edited since stays, and the error says where. What a copy replaced goes back before Loadout deletes that copy, so trouble with one can't cost the user the other.
- A paused **Target** resumes by itself once the outside cause is gone (after restarting Loadout if the cause was an environment variable, since OS processes read environment variables at launch). The user is never forced to act inside Loadout to undo a change they made elsewhere.
