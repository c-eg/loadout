import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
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

function testWindow() {
  const send = vi.fn<(channel: string, result: unknown) => void>();
  const webContents = Object.assign(new EventEmitter(), {
    send,
    isDestroyed: () => false,
  });
  const window = Object.assign(new EventEmitter(), { webContents });
  return { window: window as unknown as BrowserWindow, send };
}

afterEach(() => {
  vi.useRealTimers();
  powerMonitor.removeAllListeners();
});

it("leaves feedback to a manual caller joining coincident focus and wake checks", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const branch = delayBranchResponse(sandbox);
  const engine = sandbox.launchEngine();
  const { window, send } = testWindow();
  const checkForUpdates = registerWindowUpdateChecks(window, engine);
  window.emit("focus");
  powerMonitor.emit("resume");
  await branch.started;
  const manual = checkForUpdates();
  branch.release();
  expect(await manual).toMatchObject({ kind: "completed", checked: 1 });
  // Let the scheduled continuation send any pending feedback before asserting.
  await setImmediate();
  expect(send).not.toHaveBeenCalled();
  window.emit("closed");
});

it("reports a manual failure only to the caller when focus and wake arrive mid-check", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const branch = delayBranchResponse(sandbox);
  sandbox.github.simulateRateLimit();
  const { window, send } = testWindow();
  const checkForUpdates = registerWindowUpdateChecks(
    window,
    sandbox.launchEngine()
  );
  const manual = checkForUpdates();
  await branch.started;
  window.emit("focus");
  powerMonitor.emit("resume");
  branch.release();
  await expect(manual).rejects.toThrow(/rate limit/);
  await setImmediate();
  expect(send).not.toHaveBeenCalled();
  window.emit("closed");
});

it("checks periodically while open and stops polling and responding to wake after close", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const completed = await sandbox.launchEngine().checkForUpdates();
  vi.useFakeTimers();
  const { window, send } = testWindow();
  const checkForUpdatesIfDue = vi
    .fn<CoreEngine["checkForUpdatesIfDue"]>()
    .mockResolvedValueOnce({ kind: "skipped" })
    .mockResolvedValue(completed);
  registerWindowUpdateChecks(window, {
    checkForUpdatesIfDue,
    checkForUpdates: vi.fn<CoreEngine["checkForUpdates"]>(),
  });

  await vi.advanceTimersByTimeAsync(60_000);
  expect(checkForUpdatesIfDue).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).toHaveBeenCalledWith(scheduledCheckFinished, completed);

  window.emit("closed");
  powerMonitor.emit("resume");
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(checkForUpdatesIfDue).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
