# Limit which files Windows setup can replace or remove

Windows can remember an installation after someone has deleted Loadout or reused its folder. Because uninstalling the old version can remove that entire folder, a saved path alone is insufficient evidence that its contents belong to Loadout.

## Repair

When Windows records an installation but the executable is missing, offer **Repair Loadout**. If the old folder is missing or empty, suggest that location and allow another empty folder. Restore the application and shortcuts while preserving the profile. Keep the interactive downgrade confirmation when the recorded version is newer.

If files remain in the old folder, stop even if the user selects a different destination. Explain the risk and offer **Open folder** and **Retry**. Silent repair follows the same folder checks and returns a distinct error code for an ambiguous folder. Silent downgrades remain available without a prompt.

## Desktop shortcuts

Check only the current user's desktop shortcut named `Loadout.lnk`. Treat it as the standard shortcut only when it points to the registered installation's executable and has no launch arguments. This avoids scanning the desktop or storing a separate preference. A manually created shortcut matching those conditions is indistinguishable from one created by setup and will also be removed on uninstall.

The Finish page offers a desktop shortcut, checked only when the standard shortcut exists. Honour the user's choice and update the destination if the installation moves. If the name is taken by a different shortcut, leave it alone, disable the option and explain why. Silent installs preserve existing standard shortcuts across moves without creating new ones.
