import { powerMonitor, type BrowserWindow } from "electron";
import type { CoreEngine } from "../core";
import { messageOf } from "../shared/error-message";
import {
  scheduledCheckFinished,
  type ScheduledCheckResult,
} from "../shared/loadout-bridge";

export function registerWindowUpdateChecks(
  window: BrowserWindow,
  engine: Pick<CoreEngine, "checkForUpdatesIfDue">
) {
  const contents = window.webContents;

  async function checkIfDue() {
    let result: ScheduledCheckResult;
    try {
      if (!(await engine.checkForUpdatesIfDue())) return;
      result = { kind: "checked" };
    } catch (error) {
      result = { kind: "error", message: messageOf(error) };
    }
    if (!contents.isDestroyed()) contents.send(scheduledCheckFinished, result);
  }

  contents.once("did-finish-load", checkIfDue);
  window.on("focus", checkIfDue);
  powerMonitor.on("resume", checkIfDue);
  const timer = setInterval(checkIfDue, 60_000);
  window.once("closed", () => {
    clearInterval(timer);
    powerMonitor.off("resume", checkIfDue);
  });
}
