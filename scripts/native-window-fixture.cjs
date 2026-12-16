// Preloaded with `-r` into the main process of a screenshot session launched
// with `nativeWindow: true`, before the app runs. Windows only draws the window
// controls of a window that is really shown, so this shows each window without
// activating it, off every display and off the taskbar, where it keeps painting
// without stealing focus or appearing in front of the user.
const { app, screen } = require("electron");

app.on("browser-window-created", (_event, window) => {
  const displays = screen.getAllDisplays().map((display) => display.bounds);
  const left = Math.min(...displays.map((bounds) => bounds.x));
  const top = Math.min(...displays.map((bounds) => bounds.y));
  window.setFocusable(false);
  window.setSkipTaskbar(true);
  window.setPosition(left - window.getSize()[0] - 100, top);
  window.show = () => window.showInactive();
});
