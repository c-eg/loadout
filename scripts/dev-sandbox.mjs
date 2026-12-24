import { resolve } from "node:path";
import { app, shell } from "electron";

const root = resolve(".loadout-dev");
app.setPath("home", process.env.HOME);
app.commandLine.removeSwitch("user-data-dir");
app.setPath("appData", root);
app.setLoginItemSettings = () => {
  throw new Error("Windows startup is disabled in the Loadout sandbox.");
};
shell.openExternal = async () => {
  throw new Error("External links are disabled in the Loadout sandbox.");
};

await import("../out/main/index.js");
