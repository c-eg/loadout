import { powerMonitor, type BrowserWindow } from "electron";
import type { CoreEngine } from "../core";
import {
  checkFinished,
  outcomeOf,
  type CheckEvent,
  type CheckOutcome,
  type LoadoutOperations,
} from "../shared/loadout-bridge";
import {
  coverage,
  isGitHubLimit,
  limitMessage,
  outcomeMessages,
  tryAgainAt,
} from "../shared/update-messages";

interface WindowsFeedback {
  background(): boolean;
  notify(body: string): void;
}

export function registerWindowUpdateChecks(
  window: BrowserWindow,
  engine: Pick<
    CoreEngine,
    "checkForUpdatesIfDue" | "checkForUpdates" | "recordCheckAlerts"
  >,
  windows?: WindowsFeedback
) {
  const contents = window.webContents;
  let stopped = false;

  function finished() {
    return stopped || contents.isDestroyed();
  }

  function send(event: CheckEvent) {
    if (!finished()) {
      contents.send(checkFinished, event);
    }
  }

  async function notifyManual(result: CheckOutcome) {
    if (!windows) {
      return;
    }

    const state = result.kind === "completed" ? undefined : result.state;
    const interruption = state?.interruption;
    const limited = isGitHubLimit(interruption?.reason);
    const messages = [];

    if (result.kind === "error") {
      messages.push("Couldn't finish checking for updates.");

      if (limited) {
        messages.push(limitMessage);
      }
    }

    if (result.kind === "skipped") {
      messages.push(
        result.reason === "no-skills" ? "No Skills to check." : "No check ran."
      );
    }

    if (interruption) {
      const { checked, total } = interruption;

      if (checked !== total || result.kind === "error") {
        messages.push(coverage(checked, total));
      }
    }

    const outcomes = result.kind === "completed" ? result : interruption;

    if (outcomes) {
      messages.push(...outcomeMessages(outcomes));
    }

    if (state?.kind === "waiting") {
      messages.push(tryAgainAt(state.retryAt));
    }

    if (result.kind === "error" && !limited) {
      messages.push(result.message);
    }

    if (result.kind === "completed" && !messages.length) {
      const { checked } = result;
      messages.push(
        `Checked ${checked} ${checked === 1 ? "Skill" : "Skills"}. No updates found.`
      );
    }

    // Only native alerts suppress later native reminders. Manual requests
    // always get their own result.
    if (result.kind !== "skipped") {
      await engine.recordCheckAlerts({
        trigger: "manual",
        result,
        shown: true,
      });

      if (finished()) {
        return;
      }
    }

    windows.notify(messages.join(" "));
  }

  // A Library request owns the IPC reply. Otherwise the tray publishes the
  // manual outcome once, even when it joined an already running schedule.
  type Owner = "tray" | "library";
  interface Manual {
    kind: "manual";
    owner: Owner;
    result: ReturnType<LoadoutOperations["checkForUpdates"]>;
  }
  let active: Manual | { kind: "scheduled" } | undefined;

  async function checkIfDue() {
    if (active || finished()) {
      return;
    }

    const schedule = { kind: "scheduled" } as const;
    active = schedule;
    const result = await outcomeOf(engine.checkForUpdatesIfDue());

    if (finished()) {
      return;
    }

    if (active !== schedule) {
      // The manual caller owns its feedback.
      if (windows && result.kind !== "skipped") {
        await engine.recordCheckAlerts({
          trigger: "both",
          result,
          shown: false,
        });
      }

      return;
    }

    active = undefined;

    if (result.kind === "skipped") {
      return;
    }

    if (!windows) {
      return send(result);
    }

    const background = windows.background();
    const { thirdFailure, newlyAvailable } = await engine.recordCheckAlerts({
      trigger: "scheduled",
      result,
      shown: background,
    });

    if (finished()) {
      return;
    }

    if (!background) {
      return send(result);
    }

    if (thirdFailure) {
      windows.notify(
        "Three scheduled Skill Update Checks failed. Open Loadout to check again."
      );
    }

    if (newlyAvailable) {
      windows.notify(
        outcomeMessages({
          available: newlyAvailable,
          applied: 0,
          unavailable: 0,
        }).join(" ")
      );
    }

    send({ kind: "background" });
  }

  function startCheckIfDue() {
    void checkIfDue();
  }

  contents.once("did-finish-load", startCheckIfDue);
  window.on("focus", startCheckIfDue);
  powerMonitor.on("resume", startCheckIfDue);
  const timer = setInterval(startCheckIfDue, 60_000);

  function stop() {
    stopped = true;
    clearInterval(timer);
    powerMonitor.off("resume", startCheckIfDue);
    window.off("focus", startCheckIfDue);
    contents.off("did-finish-load", startCheckIfDue);
  }

  window.once("closed", stop);

  async function runManual() {
    try {
      const result = await outcomeOf(engine.checkForUpdates());

      if (finished()) {
        return { kind: "background" } as const;
      }

      if (windows?.background()) {
        await notifyManual(result);

        if (active?.kind === "manual" && active.owner === "tray") {
          send({ kind: "background" });
        }

        return { kind: "background" } as const;
      }

      if (active?.kind === "manual" && active.owner === "tray") {
        send({ kind: "manual", result });
      }

      return result;
    } finally {
      active = undefined;
    }
  }

  function request(owner: Owner) {
    if (finished()) {
      return Promise.resolve({ kind: "background" } as const);
    }

    if (active?.kind !== "manual") {
      active = { kind: "manual", owner, result: runManual() };
    } else if (owner === "library") {
      active.owner = owner;
    }

    return active.result;
  }

  return {
    stop,
    checkForUpdates: () => request("library"),
    async checkFromTray() {
      await request("tray");
    },
  };
}
