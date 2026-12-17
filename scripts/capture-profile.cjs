// withBuiltRef can launch older builds that use userData directly. Give
// them the same profile as builds that select a folder under appData.
const { dirname } = require("node:path");
const { app } = require("electron");

const profile = app.getPath("userData");
app.commandLine.removeSwitch("user-data-dir");
app.setPath("appData", dirname(profile));
app.setPath("userData", profile);
