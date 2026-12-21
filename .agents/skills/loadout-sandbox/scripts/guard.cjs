// A visible development build can otherwise create a real Windows startup
// entry that would launch outside this helper's isolated environment.
const { app, shell } = require("electron");
app.setPath("home", process.env.HOME);
app.setLoginItemSettings = () => {
  throw new Error("Windows startup is disabled in the Loadout sandbox.");
};
shell.openExternal = async () => {
  throw new Error("External links are disabled in the Loadout sandbox.");
};
