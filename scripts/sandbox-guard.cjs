const { app, shell } = require("electron");

// For launches that open test data. They have a home folder of their own, but
// Windows startup entries and the browser belong to the person at the keyboard.
app.setPath("home", process.env.HOME);
app.setLoginItemSettings = () => {
  throw new Error("Windows startup is disabled in the Loadout sandbox.");
};
shell.openExternal = async () => {
  throw new Error("External links are disabled in the Loadout sandbox.");
};

// Let hidden Electron tests verify both guards before trying either operation.
globalThis.loadoutSandboxGuards = {
  startup: app.setLoginItemSettings,
  external: shell.openExternal,
};
