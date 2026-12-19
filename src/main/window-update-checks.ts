import { powerMonitor, type BrowserWindow } from "electron";
import type { CoreEngine } from "../core";
import { messageOf } from "../shared/error-message";
import {
  scheduledCheckFinished,
  type CheckEvent,
  type CheckOutcome,
  type LibraryDestination,
  type LoadoutOperations,
} from "../shared/loadout-bridge";
import { coverage, outcomeMessages } from "../shared/update-messages";

interface WindowsFeedback {
  background(): boolean;
  notify(body: string, destination: LibraryDestination): void;
}

async function outcome(
  check: CoreEngine["checkForUpdates"]
): Promise<CheckOutcome> {
  try {
    return await check();
  } catch (error) {
    return { kind: "error", message: messageOf(error) };
  }
}

export function registerWindowUpdateChecks(
  window: BrowserWindow,
  engine: Pick<
    CoreEngine,
    | "checkForUpdatesIfDue"
    | "checkForUpdates"
    | "getUpdateCheckState"
    | "recordScheduledCheck"
  >,
  windows?: WindowsFeedback
) {
  const contents = window.webContents;
  function send(event: CheckEvent) {
    if (!contents.isDestroyed()) contents.send(scheduledCheckFinished, event);
  }

  async function notifyManual(result: CheckOutcome) {
    if (!windows) return;
    const state =
      result.kind !== "completed"
        ? await engine.getUpdateCheckState().catch(() => undefined)
        : undefined;
    const progress = result.kind === "completed" ? result : state?.interruption;
    const messages = [];
    if (result.kind === "error")
      messages.push("Couldn't finish checking for updates.");
    if (result.kind === "skipped") messages.push("No check ran.");
    if (progress) {
      const total =
        "total" in progress ? progress.total : progress.skills.length;
      if (progress.checked !== total || result.kind === "error")
        messages.push(coverage(progress.checked, total));
      messages.push(...outcomeMessages(progress));
    }
    if (state?.kind === "waiting")
      messages.push(
        `Try again at ${new Date(state.retryAt).toLocaleTimeString()}.`
      );
    if (result.kind === "error") messages.push(result.message);
    const failed = progress?.skills.filter((skill) => skill.unavailableReason);
    windows.notify(
      messages.join(" ") || "All Skills are up to date.",
      progress?.available
        ? { kind: "updates" }
        : failed?.length
          ? { kind: "affected", skills: failed }
          : { kind: "all" }
    );
  }

  // A Library request owns the IPC reply. Otherwise the tray publishes the
  // manual outcome once, even when it joined an already running schedule.
  let manual: ReturnType<LoadoutOperations["checkForUpdates"]> | undefined;
  let libraryRequested = false;
  let scheduled = false;

  async function checkIfDue() {
    if (scheduled || manual) return;
    scheduled = true;
    const result = await outcome(engine.checkForUpdatesIfDue);
    scheduled = false;
    if (manual || contents.isDestroyed() || result.kind === "skipped") return;
    if (!windows) return send(result);
    const background = windows.background();
    const progress =
      result.kind === "completed"
        ? result
        : (await engine.getUpdateCheckState().catch(() => undefined))
            ?.interruption;
    const { thirdFailure, newlyAvailable } = await engine.recordScheduledCheck(
      result.kind === "error" || result.checked === 0,
      background ? (progress?.skills ?? []) : []
    );
    if (contents.isDestroyed()) return;
    if (!background) return send(result);

    if (thirdFailure) {
      const failed =
        result.kind === "completed" &&
        result.skills.filter((skill) => skill.unavailableReason);
      windows.notify(
        "Three scheduled Skill Update Checks failed. Open Loadout to check again.",
        failed && failed.length
          ? { kind: "affected", skills: failed }
          : { kind: "all" }
      );
    }
    if (newlyAvailable)
      windows.notify(
        outcomeMessages({
          available: newlyAvailable,
          applied: 0,
          unavailable: 0,
        }).join(" "),
        { kind: "updates" }
      );
    send({ kind: "background" });
  }

  contents.once("did-finish-load", checkIfDue);
  window.on("focus", checkIfDue);
  powerMonitor.on("resume", checkIfDue);
  const timer = setInterval(checkIfDue, 60_000);
  window.once("closed", () => {
    clearInterval(timer);
    powerMonitor.off("resume", checkIfDue);
  });

  async function runManual() {
    try {
      const result = await outcome(engine.checkForUpdates);
      if (contents.isDestroyed()) return { kind: "background" } as const;
      if (windows?.background()) {
        await notifyManual(result);
        if (!libraryRequested) send({ kind: "background" });
        return { kind: "background" } as const;
      }
      if (!libraryRequested) send({ kind: "manual", result });
      if (result.kind === "error") throw new Error(result.message);
      return result;
    } finally {
      manual = undefined;
      libraryRequested = false;
    }
  }

  return {
    checkForUpdates() {
      libraryRequested = true;
      return (manual ??= runManual());
    },
    async checkFromTray() {
      await (manual ??= runManual()).catch(() => {
        // Already delivered through the manual channel.
      });
    },
  };
}
