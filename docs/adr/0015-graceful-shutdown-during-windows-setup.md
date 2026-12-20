# Wait for Loadout to exit safely during Windows setup and uninstall

Loadout can still be applying a Skill update when its window is hidden in the system tray. Both the Windows installer and uninstaller must request a graceful exit and wait for ongoing Skill operations to finish before replacing or removing application files, extending the [Exit Loadout decision](0014-windows-system-tray.md). Forcing Loadout to quit could interrupt a write to the Library or a Skills Folder.

Wait until the user commits to the operation and all applicable checks and confirmations have passed. Browsing folders, declining a downgrade or cancelling before approving shutdown must leave a running instance undisturbed.

When Loadout is running, both interactive wizards ask permission before requesting shutdown. Explain that ongoing Skill operations will finish first and offer **Close Loadout and continue** or **Cancel**. If Loadout is still running after 30 seconds, explain the delay and offer **Retry** or **Cancel**.

If an older version cannot accept a shutdown request, ask the user to quit manually and explain how to choose **Exit Loadout** from the tray icon when available. Offer **Retry** to check again or **Cancel** to stop the operation. Never force Loadout to quit.

Silent installation and removal request a graceful exit automatically without displaying prompts. If Loadout is still running after 30 seconds, return a distinct nonzero exit code and leave the existing installation intact.
