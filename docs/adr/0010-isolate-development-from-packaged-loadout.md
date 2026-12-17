# Isolate development builds from packaged Loadout

Development builds keep their own **Library**, settings and GitHub credentials. Separate profiles alone still let two independent **Libraries** write to the same **Skills Folders**, so development builds use sandboxed **Targets** by default.

Testing against real **Targets** requires an explicit developer opt-in. Packaged Loadout always uses the user's real **Targets** and ignores development overrides.

## Consequences

Both profiles start fresh when this separation is introduced. Earlier development data may mix test and personal **Skills**, so Loadout leaves it in place without importing or deleting it. Existing copies in real **Targets** appear as **Unmanaged Skills** in the new packaged profile.
