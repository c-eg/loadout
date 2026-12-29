// Exercise the normal window lifecycle with no taskbar, login item or focus.
const { app, dialog } = require("electron");
dialog.showErrorBox = (title, message) => {
  console.error(title, message);
  process.exit(1);
};
dialog.showMessageBoxSync = () => {
  throw new Error("Unexpected confirmation during tray exit");
};
app.getLoginItemSettings = () => ({ launchItems: [] });
app.setLoginItemSettings = () => {};
app.on("browser-window-created", (_event, window) => {
  window.webContents.setBackgroundThrottling(false);
  let visible = false;
  window.show = () => {
    visible = true;
  };
  window.hide = () => {
    visible = false;
  };
  window.focus = () => window.emit("focus");
  window.isVisible = () => visible;
});

const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const { join } = require("node:path");
const desktop = pathToFileURL(join(__dirname, "windows-shell.mjs")).href;
registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier === "electron" &&
      context.parentURL?.endsWith("/out/main/index.js")
    ) {
      return { url: desktop, shortCircuit: true };
    }

    return next(specifier, context);
  },
});
