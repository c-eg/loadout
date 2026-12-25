import { Notification, type BrowserWindow } from "electron";
import { windowIcon } from "./window-options";

// Native notifications about Skill updates, for when the window is out of sight.
export function createWindowsNotifications(
  window: BrowserWindow,
  openUpdates: () => void
) {
  const contents = window.webContents;
  // Timed-out Windows toasts can still be activated in Notification Center.
  const notifications = new Set<Notification>();
  window.once("closed", () => notifications.clear());

  return {
    background: () => !window.isVisible() || window.isMinimized(),
    notify(body: string) {
      if (contents.isDestroyed() || !Notification.isSupported()) return;
      const notification = new Notification({
        title: "Loadout Skill updates",
        body,
        icon: windowIcon,
      });
      notifications.add(notification);
      if (notifications.size > 20)
        notifications.delete(notifications.values().next().value!);
      notification.once("failed", () => notifications.delete(notification));
      notification.once("click", () => {
        notifications.delete(notification);
        openUpdates();
      });
      notification.show();
    },
  };
}
