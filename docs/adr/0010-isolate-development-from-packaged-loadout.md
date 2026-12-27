# Isolate development builds from packaged Loadout

Development builds keep their own **Library**, settings and **GitHub CLI connection**. Separate profiles alone still let two independent **Libraries** write to the same **Skills Folders**, so development builds use sandboxed **Targets** by default.

Testing against real **Targets** requires an explicit developer opt-in. Packaged Loadout always uses the user's real **Targets** and ignores development overrides.

A checkout can also have test data in `.loadout-dev`, with a profile, sandboxed **Targets** and home folder of its own. Plain `pnpm dev` opens a new copy of it each time, in the system's temporary folder. Opening the original was rejected, because a real **Skills Folder** or profile could lead into it. That home hides the developer's real folders from Loadout's checks, so finding out meant following every link on the way. Nothing can lead into a new folder. The launcher refuses test data that contains links, so nothing leads out of it either.

## Consequences

Both profiles start fresh when this separation is introduced. Earlier development data may mix test and personal **Skills**, so Loadout leaves it in place without importing or deleting it. Existing copies in real **Targets** appear as **Unmanaged Skills** in the new packaged profile.
