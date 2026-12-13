# Pause and Ask When Outside Changes Break Normal Operation

When something changed outside loadout stops it from working normally, loadout never picks a winner or quietly repairs it. One example is an environment variable that makes two **Targets** share a **Skills Folder**. loadout instead pauses everything affected, writing nothing into the **Skills Folders** involved. It then explains what happened in plain words and leaves the resolution to the user. This extends the spec's rule that loadout never overwrites a **Target**'s content without explicit confirmation.

## Considered Options

- **Resolve automatically with fixed rules**, such as "the **Built-in Target** wins a folder clash": Rejected because loadout cannot know which **Target** the user cares about, and a wrong guess silently changes where **Skills** go.
- **Carry on until the user notices**: Rejected because two **Targets** writing into one **Skills Folder** overwrite each other's managed copies.

## Consequences

- The first use is detecting **Built-in Targets** whose **Skills Folders** clash because of environment variables.
- A paused **Target** resumes by itself once the outside cause is gone (after restarting loadout if the cause was an environment variable, since OS processes read environment variables at launch). The user is never forced to act inside loadout to undo a change they made elsewhere.
