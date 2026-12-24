const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
// Register before main starts, even if the launcher dies during startup.
mkdirSync(join(process.env.LOADOUT_SESSION, "electron-" + process.pid));
require("../../../../scripts/sandbox-guard.cjs");
