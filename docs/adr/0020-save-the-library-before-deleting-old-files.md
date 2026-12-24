# Save the Library before deleting old files

Another program can save to a **Skill**'s files at any moment, even while Loadout replaces them. So Loadout moves the old files aside, saves the **Library**'s record, and only then deletes them. Until the record is saved, any failure or late edit puts everything back. After that, nothing goes back.

## Considered Options

- **Put the old files back after the record is saved**: Built, then dropped. The record had to be saved again, and if that failed, Loadout would have managed a folder it never placed.
- **Compare sizes and times to find edits**: Rejected because a file can change and keep both. Loadout compares contents.

## Consequences

- Agreeing to replace or delete files covers them as they were when the user was asked. If they have changed since, or a newer version would take their place, Loadout asks again.
- Loadout looks at every folder it moved aside right before saving the record, because a program with a file open can still save to it there.
- Old files are deleted one at a time, after another look at each. If one was saved meanwhile, it stays and a notification says where. `SKILL.md` goes last, so what is left still counts as an **Unmanaged Skill** that the user can delete in Loadout.
- Two kinds of save can still be lost: to a file that is already deleted, and one Loadout can't put back, such as on a full drive. Loadout says so about the second.
- These notifications stay until dismissed, because this can happen while nobody waits for an answer.
- If placing several copies fails partway, Loadout takes back only those without edits, and the error says where the others are. What a copy replaced goes back before that copy is deleted, so trouble with one can't cost the user the other.
