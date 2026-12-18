import { EventEmitter } from "node:events";
import { powerMonitor, type BrowserWindow } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import type { CoreEngine } from "../core";
import {
  delayBranchResponse,
  useCoreSandbox,
} from "../core/testing/core-sandbox";
import { pdfToolsFiles } from "../core/testing/skill-fixtures";
import { scheduledCheckFinished } from "../shared/loadout-bridge";
import { registerWindowUpdateChecks } from "./window-update-checks";

vi.mock("electron", () => ({ powerMonitor: new EventEmitter() }));
const sandbox = useCoreSandbox();

it("leaves feedback to a manual caller joining coincident focus and wake checks", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const branch = delayBranchResponse(sandbox);
  const engine = sandbox.launchEngine();
  const send = vi.fn<(channel: string, result: unknown) => void>();
  const webContents = Object.assign(new EventEmitter(), {
    send,
    isDestroyed: () => false,
  });
  const window = Object.assign(new EventEmitter(), { webContents });
  const checkForUpdates = registerWindowUpdateChecks(
    window as unknown as BrowserWindow,
    engine
  );
  window.emit("focus");
  powerMonitor.emit("resume");
  await branch.started;
  const manual = checkForUpdates();
  branch.release();
  expect(await manual).toEqual({ kind: "completed" });
  window.emit("closed");
  expect(send).not.toHaveBeenCalled();
});

afterEach(() => {
  vi.useRealTimers();
  powerMonitor.removeAllListeners();
});

it("checks periodically while open and stops polling and responding to wake after close", async () => {
  vi.useFakeTimers();
  const send = vi.fn<(channel: string, result: unknown) => void>();
  const webContents = Object.assign(new EventEmitter(), {
    send,
    isDestroyed: () => false,
  });
  const window = Object.assign(new EventEmitter(), { webContents });
  const checkForUpdatesIfDue = vi
    .fn<() => Promise<boolean>>()
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true);
  registerWindowUpdateChecks(window as unknown as BrowserWindow, {
    checkForUpdatesIfDue,
    checkForUpdates: vi.fn<CoreEngine["checkForUpdates"]>(),
  });

  await vi.advanceTimersByTimeAsync(60_000);
  expect(checkForUpdatesIfDue).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).toHaveBeenCalledWith(scheduledCheckFinished, {
    kind: "checked",
  });

  window.emit("closed");
  powerMonitor.emit("resume");
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(checkForUpdatesIfDue).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
