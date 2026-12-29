// Exercise the packaged startup branch in the regular Electron smoke suite.
// Keep the fixture out of the app bundle and the native window off the desktop.
const { app } = require("electron");

app.getLoginItemSettings = () => ({ launchItems: [] });
app.setLoginItemSettings = () => {};
app.setPath("appData", app.getPath("userData"));
app.commandLine.removeSwitch("user-data-dir");
Object.defineProperty(app, "isPackaged", { value: true });
app.once("ready", () => app.dock?.hide());
app.on("browser-window-created", (_event, window) => {
  window.webContents.setBackgroundThrottling(false);
  window.show = () => {};
});

// scripts/github-fixture.cjs already keeps requests on this computer.
if (!globalThis.loadoutGitHubFixture) {
  globalThis.fetch = async () => {
    throw new Error("Unexpected network request in the packaged profile test.");
  };
}
