import { powerMonitor, type BrowserWindow } from "electron";
import type { CoreEngine } from "../core";
import { messageOf } from "../shared/error-message";
import {
  checkFinished,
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
    | "recordCheckAlerts"
  >,
  windows?: WindowsFeedback
) {
  const contents = window.webContents;
  let stopped = false;
  const finished = () => stopped || contents.isDestroyed();
  function send(event: CheckEvent) {
    if (!finished()) contents.send(checkFinished, event);
  }

  async function notifyManual(result: CheckOutcome) {
    if (!windows) return;
    const state =
      result.kind !== "completed"
        ? await engine.getUpdateCheckState().catch(() => undefined)
        : undefined;
    const progress = result.kind === "completed" ? result : state?.interruption;
    if (finished()) return;
    const messages = [];
    if (result.kind === "error")
      messages.push("Couldn't finish checking for updates.");
    if (result.kind === "skipped")
      messages.push(
        state?.kind === "idle" ? "No Skills to check." : "No check ran."
      );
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
    if (result.kind === "completed" && !messages.length) {
      const { checked } = result;
      messages.push(
        `Checked ${checked} ${checked === 1 ? "Skill" : "Skills"}. No updates found.`
      );
    }
    // Only native alerts suppress later native reminders. Manual requests
    // always get their own result and never change the scheduled streak.
    if (result.kind !== "skipped" && progress?.available) {
      await engine.recordCheckAlerts("manual", progress.skills);
      if (finished()) return;
    }
    const failed = progress?.skills.filter((skill) => skill.unavailableReason);
    windows.notify(
      messages.join(" "),
      progress?.available
        ? { kind: "updates" }
        : failed?.length
          ? { kind: "affected", skills: failed }
          : { kind: "all" }
    );
  }

  // A Library request owns the IPC reply. Otherwise the tray publishes the
  // manual outcome once, even when it joined an already running schedule.
  type Owner = "tray" | "library";
  type Manual = {
    kind: "manual";
    owner: Owner;
    result: ReturnType<LoadoutOperations["checkForUpdates"]>;
  };
  let active: Manual | { kind: "scheduled" } | undefined;

  async function checkIfDue() {
    if (active || finished()) return;
    const schedule = { kind: "scheduled" } as const;
    active = schedule;
    const result = await outcome(engine.checkForUpdatesIfDue);
    if (finished()) return;
    if (active !== schedule) {
      // A joined failure is manual. A successful due check still breaks
      // the streak even though the manual caller owns its feedback.
      if (windows && result.kind === "completed" && result.checked)
        await engine.recordCheckAlerts("success", []);
      return;
    }
    active = undefined;
    if (result.kind === "skipped") return;
    if (!windows) return send(result);
    const background = windows.background();
    const progress =
      result.kind === "completed"
        ? result
        : (await engine.getUpdateCheckState().catch(() => undefined))
            ?.interruption;
    if (finished()) return;
    const { thirdFailure, newlyAvailable } = await engine.recordCheckAlerts(
      result.kind === "error" || result.checked === 0 ? "failure" : "success",
      background ? (progress?.skills ?? []) : []
    );
    if (finished()) return;
    if (!background) return send(result);

    if (thirdFailure) {
      const failed = progress?.skills.filter(
        (skill) => skill.unavailableReason
      );
      windows.notify(
        "Three scheduled Skill Update Checks failed. Open Loadout to check again.",
        failed?.length ? { kind: "affected", skills: failed } : { kind: "all" }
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
  function stop() {
    stopped = true;
    clearInterval(timer);
    powerMonitor.off("resume", checkIfDue);
    window.off("focus", checkIfDue);
    contents.off("did-finish-load", checkIfDue);
  }
  window.once("closed", stop);

  async function runManual() {
    try {
      const result = await outcome(engine.checkForUpdates);
      if (finished()) return { kind: "background" } as const;
      if (windows?.background()) {
        await notifyManual(result);
        if (active?.kind === "manual" && active.owner === "tray")
          send({ kind: "background" });
        return { kind: "background" } as const;
      }
      if (active?.kind === "manual" && active.owner === "tray")
        send({ kind: "manual", result });
      if (result.kind === "error") throw new Error(result.message);
      return result;
    } finally {
      active = undefined;
    }
  }

  function request(owner: Owner) {
    if (finished()) return Promise.resolve({ kind: "background" } as const);
    if (active?.kind !== "manual")
      active = { kind: "manual", owner, result: runManual() };
    else if (owner === "library") active.owner = owner;
    return active.result;
  }

  return {
    stop,
    checkForUpdates: () => request("library"),
    async checkFromTray() {
      await request("tray").catch(() => {
        // Already delivered through the manual channel.
      });
    },
  };
}
