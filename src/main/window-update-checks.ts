import { powerMonitor, type BrowserWindow } from "electron";
import type { CoreEngine } from "../core";
import { messageOf } from "../shared/error-message";
import {
  scheduledCheckFinished,
  type ScheduledCheckResult,
} from "../shared/loadout-bridge";

export function registerWindowUpdateChecks(
  window: BrowserWindow,
  engine: Pick<CoreEngine, "checkForUpdatesIfDue" | "checkForUpdates">
) {
  const contents = window.webContents;
  // A manual IPC reply takes over feedback, even if the scheduler started
  // the check. Sending both could replace the result behind an open dialog.
  let feedbackOwner: "manual" | "scheduled" | undefined;

  async function checkIfDue() {
    if (feedbackOwner) return;
    feedbackOwner = "scheduled";
    let result: ScheduledCheckResult | undefined;
    try {
      const check = await engine.checkForUpdatesIfDue();
      if (check.kind === "completed") result = check;
    } catch (error) {
      result = { kind: "error", message: messageOf(error) };
    }
    if (feedbackOwner !== "scheduled") return;
    feedbackOwner = undefined;
    if (result && !contents.isDestroyed())
      contents.send(scheduledCheckFinished, result);
  }

  contents.once("did-finish-load", checkIfDue);
  window.on("focus", checkIfDue);
  powerMonitor.on("resume", checkIfDue);
  const timer = setInterval(checkIfDue, 60_000);
  window.once("closed", () => {
    clearInterval(timer);
    powerMonitor.off("resume", checkIfDue);
  });

  return async function checkForUpdates() {
    feedbackOwner = "manual";
    try {
      return await engine.checkForUpdates();
    } finally {
      feedbackOwner = undefined;
    }
  };
}
