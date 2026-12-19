# Windows startup and tray behaviour

> **Research date:** 2026-12-19
>
> **Scope:** How [Loadout’s three Windows preferences](../../GLOSSARY.md#window-behaviour) should interact at sign-in and when the user opens, minimises or closes the window.

---

## Recommendation

**Keep all three preferences independently opt-in.** Allow **Start Loadout with Windows** even when **Minimise to tray** and **Close to tray** are both off. In that case, start silently in the tray at sign-in. Once the user opens Loadout, minimising leaves it on the taskbar and closing quits it. Changing one preference should never change either of the others.

## What Windows recommends

Microsoft describes [startup as launching an app at sign-in](https://support.microsoft.com/en-us/windows/experience/startup-boot/configure-startup-applications-in-windows). Its [Windows 7 notification area guide](https://learn.microsoft.com/en-us/windows/win32/uxguide/winenv-notification#minimizing-programs-to-the-notification-area) favours the taskbar, makes tray minimisation opt-in and advises against using Close to minimise. Neither source requires a particular combination of preferences. Offering Close to tray is a Loadout choice.

## Desktop precedents

- **KeePassXC** can [start hidden](https://github.com/keepassxreboot/keepassxc/blob/ba978178bff93bec369849239b098b264c97b870/src/main.cpp#L220-L226) with a [working tray icon](https://github.com/keepassxreboot/keepassxc/blob/ba978178bff93bec369849239b098b264c97b870/src/gui/MainWindow.cpp#L1786-L1801) even when [both close and minimise options](https://github.com/keepassxreboot/keepassxc/blob/ba978178bff93bec369849239b098b264c97b870/src/gui/MainWindow.cpp#L1356-L1392) are off.
- **qBittorrent** separates [Windows startup, initial window state and both tray actions](https://github.com/qbittorrent/qBittorrent/blob/06b83d49b4e222ac3e30abc6da23aadf2c23b430/src/gui/optionsdialog.cpp#L315-L345). [Hidden startup requires active tray integration](https://github.com/qbittorrent/qBittorrent/blob/06b83d49b4e222ac3e30abc6da23aadf2c23b430/src/app/application.cpp#L939-L956). Only the [Minimized state consults Minimise to tray](https://github.com/qbittorrent/qBittorrent/blob/06b83d49b4e222ac3e30abc6da23aadf2c23b430/src/gui/mainwindow.cpp#L488-L523). Both apps’ startup preferences can also affect manual launches.
- **Bitwarden** uses a [Windows login argument](https://github.com/bitwarden/clients/blob/f16227fe3714f06768fb207ef7f40ba87412cb35/apps/desktop/src/main/messaging.main.ts#L115-L130) to [distinguish sign-in from manual launch](https://github.com/bitwarden/clients/blob/f16227fe3714f06768fb207ef7f40ba87412cb35/apps/desktop/src/main.ts#L442-L451), but its [tray icon and close behaviour](https://github.com/bitwarden/clients/blob/f16227fe3714f06768fb207ef7f40ba87412cb35/apps/desktop/src/main/tray.main.ts#L78-L109) share one background setting.
- **[Teams](https://support.microsoft.com/en-us/teams/notifications-settings/change-settings-in-microsoft-teams)** documents separate startup and close choices without specifying every combination.

## Agreed Loadout behaviour

1. **Manual launch always opens Loadout.** Restore and focus the existing window if already running, as [Bitwarden does on relaunch](https://github.com/bitwarden/clients/blob/f16227fe3714f06768fb207ef7f40ba87412cb35/apps/desktop/src/main/window.main.ts#L262-L275). Windows can [hide tray icons](https://support.microsoft.com/en-us/accessibility/windows/navigate-and-explore-the-windows-taskbar). If Loadout detects a [tray setup failure](windows-tray-failures.md), silently use normal taskbar behaviour for the session and preserve the preferences.
2. **Show the tray icon while any of the three preferences is on.** Double-click restores the window. Right-click offers only **Check for Skill Updates** and **Exit Loadout**. Exit bypasses **Close to tray**, lets any Skill update being applied finish, then quits without prompting or changing the next sign-in preference.
