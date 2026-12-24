# Isolate development builds from packaged Loadout

Development builds keep their own **Library**, settings and GitHub credentials. Separate profiles alone still let two independent **Libraries** write to the same **Skills Folders**, so development builds use sandboxed **Targets** by default.

Testing against real **Targets** requires an explicit developer opt-in. Packaged Loadout always uses the user's real **Targets** and ignores development overrides.

A checkout can also have test data in `.loadout-dev`, which plain `pnpm dev` opens with a profile, sandboxed **Targets** and home folder of its own. That home hides the developer's real folders from Loadout's checks. So the launcher checks first that nothing in the test data is a link, and that no real **Skills Folder** or profile leads into it.

## Consequences

Both profiles start fresh when this separation is introduced. Earlier development data may mix test and personal **Skills**, so Loadout leaves it in place without importing or deleting it. Existing copies in real **Targets** appear as **Unmanaged Skills** in the new packaged profile.
