import { app } from "electron";
import "./sandbox-guard.cjs";

app.setPath("appData", process.env.LOADOUT_DEV_DATA);

await import("../out/main/index.js");
