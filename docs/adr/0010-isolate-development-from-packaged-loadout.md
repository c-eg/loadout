# Isolate development builds from packaged Loadout

Development builds keep their own **Library**, settings and **GitHub CLI connection**. Separate profiles alone still let two independent **Libraries** write to the same **Skills Folders**, so development builds use sandboxed **Targets** by default.

Preview (`pnpm start`) keeps the development profile and requires an explicit opt-in to test against real **Targets**. Packaged Loadout always uses the user's real **Targets** and ignores development overrides.

Every `pnpm dev` launch gets a new temporary home and profile, even when the shell opts into real **Targets**. The Core Engine installs sample **Skills** from a local GitHub server. The GitHub CLI connection can run only the fake CLI. The paused-tools launch points two **AI Tools** at one folder under that temporary home to reproduce a clash. Closing the app removes the data.

A checkout can also have test data in `.loadout-dev`. Use `pnpm dev --fixture` to open a temporary copy. Opening the original was rejected, because a real **Skills Folder** or profile could lead into it. That home hides the developer's real folders from Loadout's checks, so finding out meant following every link on the way. Nothing can lead into a new folder. The launcher refuses test data that contains links, so nothing leads out of it either.

## Consequences

Both profiles start fresh when this separation is introduced. Earlier development data may mix test and personal **Skills**, so Loadout leaves it in place without importing or deleting it. Existing copies in real **Targets** appear as **Unmanaged Skills** in the new packaged profile.
