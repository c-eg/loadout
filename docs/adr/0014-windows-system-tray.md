# Keep Skill Update Checks running in the Windows system tray

Windows users can keep Loadout running without a main taskbar button. The same Loadout instance owns the window, the tray icon and all **Skill Update Checks**, so hiding the window preserves the user's place and reopening it cannot start a second update schedule. Exiting Loadout stops background work.

## Window behaviour

On Windows, **Settings** has a **Windows** group. All three [preferences](../../GLOSSARY.md#window-behaviour) default to off for new and existing users. Each changes only the action it names.

| Preference                     | On                                                         | Off                                  |
| ------------------------------ | ---------------------------------------------------------- | ------------------------------------ |
| **Start Loadout with Windows** | Start silently in the tray at sign-in.                     | Wait for the user to launch Loadout. |
| **Minimise to tray**           | Hide the window and remove its taskbar button on minimise. | Minimise to the taskbar.             |
| **Close to tray**              | Hide the window and remove its taskbar button on close.    | Closing the window quits Loadout.    |

Someone who enables only **Start Loadout with Windows** can receive background updates at sign-in, open Loadout later, then close it to stop checks for the day. [Keeping startup independent](../research/windows-startup-and-tray.md) makes that possible without changing what the window buttons do.

Show one tray icon whenever any switch is on, including while the window is open. Remove it when all three are off. Double-clicking the icon or launching Loadout again from Start or a shortcut restores and focuses the existing window where the user left it. A manual launch always shows the window.

Right-click offers three groups separated by dividers.

- **Library** and **Settings** restore and focus the existing window on the selected screen. **Updates** is a page of the **Library**, so it has no item of its own and **Library** leads back to the list. Otherwise each screen keeps its state, as with in-app navigation. If a dialog is open, wait for the user to finish it before switching screens.
- **Check for Skill Updates** starts a manual check without opening or focusing the window.
- **Exit Loadout** bypasses **Close to tray** and quits without prompting. Let any Skill update being applied finish safely first. Leave the next sign-in preference unchanged.

If tray setup reports an error, silently use normal taskbar behaviour for that session. At sign-in, start minimised on the taskbar. Preserve all preferences. Electron attempts to restore icons when Explorer restarts, but [some registration failures are invisible to Loadout](../research/windows-tray-failures.md). Manual relaunch remains a way back in without custom monitoring, retries or warnings.

## Skill updates and notifications

Use the existing **Skill updates** settings everywhere. **Only when I ask** disables scheduled checks. **Every 6 hours** and **Every day** keep their usual schedules. Whether Loadout installs new versions by itself remains a separate choice. Preserve protections for local edits, missing copies and [Paused Targets](0006-pause-and-ask-on-outside-changes.md). These choices cover **Managed Skills** only and do not change **App Updates**.

The tray command shares the check on **Updates**, result, cooldown, GitHub limits and [retry rules](0012-share-skill-update-checks.md). If a manual request joins a scheduled check, deliver one manual result.

Choose one notification channel when the result is ready. A visible, unminimised window keeps the existing [in-app notifications and accessibility behaviour](0013-accessibility-and-notification-standards.md), even if another app has focus. When the window is hidden or minimised, use native Windows notifications as follows. Never replay the same result as a toast on restore.

| Result while hidden or minimised               | Windows notification                                                                                                                                                             |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manual check                                   | Summarise the outcome once, including automatically applied updates, outstanding updates and any interruption or failure.                                                        |
| Scheduled check with nothing requiring action  | Stay silent, including when all updates were applied automatically.                                                                                                              |
| Scheduled check finds updates requiring action | Notify once per Managed Skill and available revision. A newer revision or a different Skill can trigger another notification.                                                    |
| Scheduled checks keep failing                  | Notify once on the third consecutive failed scheduled check. Suppress further failure alerts until a successful check resets the count. Skipped checks do not count as failures. |

This extends [ADR-0012](0012-share-skill-update-checks.md) for scheduled checks that succeed but leave work for the user. A hidden window gives the user no opportunity to see what changed. Repeating the same alert on every check would defeat the purpose of running quietly.

Clicking a Windows notification opens **Updates** in the existing window, which lists pending updates and any **Skills** Loadout couldn't check.
