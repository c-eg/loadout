# Make local data removal an explicit choice during Windows uninstall

Keeping the Library lets users reinstall Loadout without losing their work, but some users want to remove their local data when they uninstall. Only the interactive uninstaller offers **Also delete my Loadout data**, unchecked by default. Upgrades, downgrades, reinstalls, repairs and silent uninstalls preserve user data.

Only the current Windows user's [default packaged profile](../../GLOSSARY.md#profiles) is eligible for profile deletion. Its location is `%APPDATA%\Loadout Desktop`. Preserve custom profiles, the [development and earlier source-run profiles](0010-isolate-development-from-packaged-loadout.md) and other users' data.

Before deleting any profile data, ask for separate confirmation and warn that Skills stored only in the Library will be permanently lost. Deletion includes settings, tracking records and the local GitHub sign-in. It does not revoke authorization on GitHub.

Leave every Skill in every Target untouched. As [the Library and Target copies are independent](0003-canonical-library-and-managed-copies.md), a fresh profile sees those copies as Unmanaged Skills when the user enables the Targets again.

## Installer cache

On both interactive and silent uninstalls, remove the current user's cached installer from `%LOCALAPPDATA%\loadout-updater` even when the user keeps their profile. The installer can be downloaded again and takes up disk space. Preserve the cache when replacing Loadout during an upgrade, downgrade, repair or reinstall.

## Incomplete cleanup

If the app has been removed but cleanup fails, keep the uninstall complete. The interactive uninstaller explains which folder still contains files and offers **Retry** and **Open folder**. Report app removal and cleanup separately so users know what remains.

If silent uninstall removes the app but cannot clear the installer cache, log the cleanup failure and return a successful exit code. Automated deployments can then distinguish a leftover cache from a failed uninstall.
