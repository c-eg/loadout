import { join } from "node:path";
import { app } from "electron";
import "./sandbox-guard.cjs";

app.setPath("appData", join(import.meta.dirname, "../.loadout-dev"));

await import("../out/main/index.js");
