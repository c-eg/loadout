# Windows tray icon failures

> **Research date:** 2026-12-19
>
> **Scope:** How Loadout should respond when it cannot create a Windows tray icon, including [startup at sign-in](windows-startup-and-tray.md).

---

## Recommendation

**Fall back silently when Loadout can detect a setup error.** If tray setup throws or the icon image is missing, log the error and keep [all three preferences](../../GLOSSARY.md#window-behaviour) unchanged. For that session, start minimised on the taskbar at sign-in, minimise to the taskbar and let Close quit. Leave taskbar recovery to Electron.

The main drawback is that someone who enabled **Close to tray** could quit unintentionally and miss scheduled checks. A one-time warning could explain that change, but it would only cover errors Loadout can detect. We recommend skipping the warning and custom monitoring for the first version.

Keep [double-click to open](https://github.com/electron/electron/blob/v45.7.0/docs/api/tray.md#L120-L129) and always [restore and focus the existing window on relaunch](https://github.com/electron/electron/blob/v45.7.0/docs/api/app.md#L1188-L1197). Relaunch is the recovery path even when Electron reports no error.

## What Loadout can detect

[Electron 45.7.0](../../pnpm-lock.yaml#L45-L47) can [throw during tray construction](https://github.com/electron/electron/blob/v45.7.0/shell/browser/api/electron_api_tray.cc#L71-L99). But if [Windows rejects registration](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shell_notifyiconw#return-value), Electron [logs a warning](https://github.com/electron/electron/blob/v45.7.0/shell/browser/ui/win/notify_icon.cc#L56-L64) and [retains the icon object](https://github.com/electron/electron/blob/v45.7.0/shell/browser/ui/win/notify_icon_host.cc#L213-L219). Neither successful construction nor [`isDestroyed()`](https://github.com/electron/electron/blob/v45.7.0/shell/browser/api/electron_api_tray.cc#L200-L202) proves registration.

When Explorer recreates the taskbar, Electron [listens for `TaskbarCreated`](https://github.com/electron/electron/blob/v45.7.0/shell/browser/ui/win/notify_icon_host.cc#L164-L172), [resets each icon](https://github.com/electron/electron/blob/v45.7.0/shell/browser/ui/win/notify_icon_host.cc#L249-L253) and [logs any failure to re-add it](https://github.com/electron/electron/blob/v45.7.0/shell/browser/ui/win/notify_icon.cc#L126-L148). The [initial failure path](https://github.com/electron/electron/blob/v45.7.0/shell/browser/ui/win/notify_icon.cc#L59-L64) schedules no retry itself.

## Desktop precedents

- **PowerToys** records the [actual Windows result](https://github.com/microsoft/PowerToys/blob/956d363754a5f3b2fb8bc5a2fdcc3c41fe4c0707/src/runner/tray_icon.cpp#L539), [retries silently during Explorer startup](https://github.com/microsoft/PowerToys/blob/956d363754a5f3b2fb8bc5a2fdcc3c41fe4c0707/src/runner/tray_icon.cpp#L266-L275) and [re-adds the icon on taskbar restart](https://github.com/microsoft/PowerToys/blob/956d363754a5f3b2fb8bc5a2fdcc3c41fe4c0707/src/runner/tray_icon.cpp#L429-L433).
- **Element Desktop (Electron)** checks [whether it has a tray object](https://github.com/element-hq/element-desktop/blob/264c591b9cbec73782fc6c95aa94b4dc9ac32754/src/tray.ts#L18-L22) before [hiding on close](https://github.com/element-hq/element-desktop/blob/264c591b9cbec73782fc6c95aa94b4dc9ac32754/src/electron-main.ts#L542-L557). A [manual relaunch restores the window](https://github.com/element-hq/element-desktop/blob/264c591b9cbec73782fc6c95aa94b4dc9ac32754/src/electron-main.ts#L617-L627).
- **Xum (Electron)** [logs a missing image or constructor exception](https://github.com/coder/xum/blob/05b1e27e9e183c148f4052f98b8579d70deed344/src/desktop/main.ts#L704-L719). Without a tray object it [allows normal close](https://github.com/coder/xum/blob/05b1e27e9e183c148f4052f98b8579d70deed344/src/desktop/main.ts#L1260-L1268) and [quits on Windows after the last window closes](https://github.com/coder/xum/blob/05b1e27e9e183c148f4052f98b8579d70deed344/src/desktop/main.ts#L1666-L1670).
- **KeePassXC** [minimises normally if the tray icon is disabled](https://github.com/keepassxreboot/keepassxc/blob/ba978178bff93bec369849239b098b264c97b870/src/gui/MainWindow.cpp#L1790-L1801) and [retries when the icon or system tray appears unavailable](https://github.com/keepassxreboot/keepassxc/blob/ba978178bff93bec369849239b098b264c97b870/src/gui/MainWindow.cpp#L1564-L1576). These checks cover [Qt visibility](https://github.com/keepassxreboot/keepassxc/blob/ba978178bff93bec369849239b098b264c97b870/src/gui/MainWindow.cpp#L1833-L1836) and [platform support](https://github.com/qt/qtbase/blob/v6.10.0/src/plugins/platforms/windows/qwindowssystemtrayicon.h#L35). Qt 6.10 on Windows [discards the registration result](https://github.com/qt/qtbase/blob/v6.10.0/src/plugins/platforms/windows/qwindowssystemtrayicon.cpp#L276-L280).
