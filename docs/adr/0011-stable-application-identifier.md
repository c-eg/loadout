# Keep Loadout's application identifier stable across releases

Packaged Loadout uses `uk.co.conoregan.loadout` as its permanent application identifier. Basing it on the developer's domain keeps it independent of GitHub account and repository names and avoids the hyphen in `c-eg` that would complicate [Linux desktop integration](https://docs.flatpak.org/en/latest/conventions.html#application-ids).

[electron-builder derives the Windows NSIS installer GUID from the application identifier](https://www.electron.build/docs/nsis/#guid-vs-application-name). Changing the identifier after release could cause Windows to treat an upgrade as a separate installation, so retain it even if the branding or domain changes.
