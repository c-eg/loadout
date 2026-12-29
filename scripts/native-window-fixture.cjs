// Preloaded with `-r` into the main process of a screenshot session launched
// with `nativeWindow: true`, before the app runs. Windows only draws the window
// controls of a window that is really shown, so this shows each window without
// activating it, off every display and off the taskbar, where it keeps painting
// without stealing focus or appearing in front of the user.
const { app, screen } = require("electron");

const displayChanges = [
  "display-added",
  "display-removed",
  "display-metrics-changed",
];

app.on("browser-window-created", (_event, window) => {
  // Stays left of every display, even one connected during the session.
  function moveOffDisplays() {
    const displays = screen.getAllDisplays().map((display) => display.bounds);
    const left = Math.min(...displays.map((bounds) => bounds.x));
    const top = Math.min(...displays.map((bounds) => bounds.y));
    window.setPosition(left - window.getSize()[0] - 100, top);
  }

  window.setFocusable(false);
  window.setSkipTaskbar(true);
  moveOffDisplays();

  for (const change of displayChanges) {
    screen.on(change, moveOffDisplays);
  }

  window.once("closed", () => {
    for (const change of displayChanges) {
      screen.off(change, moveOffDisplays);
    }
  });
  window.show = () => window.showInactive();
});
