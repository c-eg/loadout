# Pause and Ask When Outside Changes Break Normal Operation

When something changed outside Loadout stops it from working normally, Loadout never picks a winner or quietly repairs it. One example is an environment variable that makes two **Targets** share a **Skills Folder**. Loadout instead pauses everything affected, writing nothing into the **Skills Folders** involved. It then explains what happened in plain words and leaves the resolution to the user. This extends the spec's rule that Loadout never overwrites a **Target**'s content without explicit confirmation.

## Considered Options

- **Resolve automatically with fixed rules**, such as "the **Built-in Target** wins a folder clash": Rejected because Loadout cannot know which **Target** the user cares about, and a wrong guess silently changes where **Skills** go.
- **Carry on until the user notices**: Rejected because two **Targets** writing into one **Skills Folder** overwrite each other's managed copies.

## Consequences

- The first use is detecting **Built-in Targets** whose **Skills Folders** clash because of environment variables.
- Agreeing to replace an **Unmanaged Skill** covers the folder as it was when the user was asked. Loadout compares it again as it moves it aside, and puts it back and asks again if anything in it changed.
- If placing several copies fails partway, Loadout takes back only those still exactly as it placed them. Anything edited since stays, and the error says where.
- A paused **Target** resumes by itself once the outside cause is gone (after restarting Loadout if the cause was an environment variable, since OS processes read environment variables at launch). The user is never forced to act inside Loadout to undo a change they made elsewhere.
