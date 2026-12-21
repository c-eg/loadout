const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { app, shell } = require("electron");
// Register before main starts, even if the launcher dies during startup.
mkdirSync(join(process.env.LOADOUT_SESSION, "electron-" + process.pid));
app.setPath("home", process.env.HOME);
// A visible development build can otherwise create a real Windows startup
// entry that would launch outside this helper's isolated environment.
app.setLoginItemSettings = () => {
  throw new Error("Windows startup is disabled in the Loadout sandbox.");
};
shell.openExternal = async () => {
  throw new Error("External links are disabled in the Loadout sandbox.");
};
