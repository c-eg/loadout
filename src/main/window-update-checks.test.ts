import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import { powerMonitor, type BrowserWindow } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import type { CoreEngine } from "../core";
import {
  delayBranchResponse,
  useCoreSandbox,
} from "../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../core/testing/skill-fixtures";
import { checkFinished } from "../shared/loadout-bridge";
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
  const { checkForUpdates } = registerWindowUpdateChecks(window, engine);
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
  const { checkForUpdates } = registerWindowUpdateChecks(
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

it("delivers one manual result in the background when the window hides during a shared check", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  sandbox.github.publish("acme/tools", { files: revisedPdfToolsFiles });
  const branch = delayBranchResponse(sandbox);
  const { window, send } = testWindow();
  let hidden = false;
  const alerts: string[] = [];
  const checks = registerWindowUpdateChecks(window, sandbox.launchEngine(), {
    background: () => hidden,
    notify: (body) => alerts.push(body),
  });
  window.emit("focus");
  await branch.started;
  const tray = checks.checkFromTray();
  const library = checks.checkForUpdates();
  hidden = true;
  branch.release();
  await tray;
  expect(await library).toEqual({ kind: "background" });
  expect(alerts).toEqual(["1 update available."]);
  expect(send).not.toHaveBeenCalled();
  hidden = false;
  await checks.checkFromTray();
  expect(send).toHaveBeenCalledWith(checkFinished, {
    kind: "manual",
    result: { kind: "skipped" },
  });
  expect(alerts).toHaveLength(1);
  window.emit("closed");
});

it("stops tray results and wake checks as soon as exit starts", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const branch = delayBranchResponse(sandbox);
  const { window, send } = testWindow();
  const alerts: string[] = [];
  const checks = registerWindowUpdateChecks(window, sandbox.launchEngine(), {
    background: () => true,
    notify: (body) => alerts.push(body),
  });
  const pending = checks.checkFromTray();
  await branch.started;
  checks.stop();
  powerMonitor.emit("resume");
  branch.release();
  await pending;
  await checks.checkFromTray();
  expect(alerts).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  window.emit("closed");
});

it("describes an empty Library in a tray result", async () => {
  const { window } = testWindow();
  const alerts: string[] = [];
  const checks = registerWindowUpdateChecks(window, sandbox.launchEngine(), {
    background: () => true,
    notify: (body) => alerts.push(body),
  });
  await checks.checkFromTray();
  expect(alerts).toEqual(["No Skills to check."]);
  window.emit("closed");
});

it("always answers manual requests but skips a scheduled alert for a revision already announced", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  sandbox.github.publish("acme/tools", { files: revisedPdfToolsFiles });
  let now = Date.now();
  const { window, send } = testWindow();
  const alerts: string[] = [];
  const checks = registerWindowUpdateChecks(
    window,
    sandbox.launchEngine(undefined, () => now),
    {
      background: () => true,
      notify: (body) => alerts.push(body),
    }
  );
  await checks.checkFromTray();
  now += 60_000;
  await checks.checkFromTray();
  window.emit("closed");
  const reopened = testWindow();
  registerWindowUpdateChecks(
    reopened.window,
    sandbox.launchEngine(undefined, () => now),
    {
      background: () => true,
      notify: (body) => alerts.push(body),
    }
  );
  now += 86_400_000;
  powerMonitor.emit("resume");
  await vi.waitFor(() => expect(reopened.send).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledTimes(2);
  expect(alerts).toEqual(["1 update available.", "1 update available."]);
  reopened.window.emit("closed");
});

it("keeps the first native reminder after a manual check in the Library", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  sandbox.github.publish("acme/tools", { files: revisedPdfToolsFiles });
  let now = Date.now();
  const { window, send } = testWindow();
  const alerts: string[] = [];
  let hidden = false;
  const checks = registerWindowUpdateChecks(
    window,
    sandbox.launchEngine(undefined, () => now),
    {
      background: () => hidden,
      notify: (body) => alerts.push(body),
    }
  );
  expect(await checks.checkForUpdates()).toMatchObject({
    kind: "completed",
    available: 1,
  });
  expect(alerts).toEqual([]);
  hidden = true;
  now += 86_400_000;
  powerMonitor.emit("resume");
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(alerts).toEqual(["1 update available."]);
  window.emit("closed");
});

it("limits a native all-clear to Skills the manual check covered", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const originalRequest = sandbox.account.request;
  const branch = delayBranchResponse(sandbox);
  const { window } = testWindow();
  const alerts: string[] = [];
  const checks = registerWindowUpdateChecks(window, sandbox.launchEngine(), {
    background: () => true,
    notify: (body) => alerts.push(body),
  });
  const check = checks.checkFromTray();
  await branch.started;
  sandbox.account.request = originalRequest;
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  branch.release();
  await check;
  expect(alerts).toEqual(["Checked 1 Skill. No updates found."]);
  window.emit("closed");
});

it("summarises an interrupted automatic download and keeps the tray check manual", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  sandbox.github.publish("acme/tools", { files: revisedPdfToolsFiles });
  sandbox.github.publish("acme/slides", {
    files: { ...slidesFiles, guide: "more" },
  });
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (url.startsWith("https://raw.githubusercontent.com/acme/slides/"))
      throw new Error("offline");
    return request(url, init);
  };
  const engine = sandbox.launchEngine();
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  const { window } = testWindow();
  const alerts: string[] = [];
  const checks = registerWindowUpdateChecks(window, engine, {
    background: () => true,
    notify: (body) => alerts.push(body),
  });
  await checks.checkFromTray();
  expect(alerts).toEqual([
    expect.stringMatching(
      /Couldn't finish.*1 Skill updated automatically.*1 update available.*Try again at/
    ),
  ]);
  expect(await engine.getUpdateSettings()).toEqual({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  window.emit("closed");
});

it("notifies once per pending revision and Skill, keeping automatic installs silent", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  sandbox.github.publish("acme/tools", { files: revisedPdfToolsFiles });
  let now = 0;
  const engine = sandbox.launchEngine(undefined, () => now);
  const { window, send } = testWindow();
  const alerts: string[] = [];
  registerWindowUpdateChecks(window, engine, {
    background: () => true,
    notify: (body) => alerts.push(body),
  });
  async function daily() {
    now += 86_400_000;
    send.mockClear();
    powerMonitor.emit("resume");
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  }
  await daily();
  window.emit("closed");
  const reopened = testWindow();
  registerWindowUpdateChecks(
    reopened.window,
    sandbox.launchEngine(undefined, () => now),
    { background: () => true, notify: (body) => alerts.push(body) }
  );
  now += 86_400_000;
  powerMonitor.emit("resume");
  await vi.waitFor(() => expect(reopened.send).toHaveBeenCalledOnce());
  reopened.window.emit("closed");
  registerWindowUpdateChecks(window, engine, {
    background: () => true,
    notify: (body) => alerts.push(body),
  });
  expect(alerts).toEqual(["1 update available."]);
  sandbox.github.publish("acme/tools", {
    files: { ...revisedPdfToolsFiles, guide: "newer" },
  });
  await daily();
  expect(alerts).toHaveLength(2);
  sandbox.github.publish("acme/slides", {
    files: { ...slidesFiles, guide: "new" },
  });
  await daily();
  expect(alerts).toHaveLength(3);
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  await daily();
  expect(alerts).toHaveLength(3);
  expect(
    (await engine.listLibrarySkills()).map((skill) => skill.update)
  ).toEqual([undefined, undefined]);
  window.emit("closed");
});

it("alerts on failure three, ignoring skips and manual failures, until a scheduled success", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const success = await sandbox.launchEngine().checkForUpdates();
  const { window, send } = testWindow();
  const alerts: string[] = [];
  const fail = vi
    .fn<CoreEngine["checkForUpdates"]>()
    .mockRejectedValue(new Error("offline"));
  let step = 0;
  const checks = registerWindowUpdateChecks(
    window,
    {
      ...sandbox.launchEngine(),
      checkForUpdates: async () => (step === 6 ? success : fail()),
      async checkForUpdatesIfDue() {
        step++;
        if (step === 3) return { kind: "skipped" };
        if (step === 6) return success;
        return fail();
      },
    },
    { background: () => true, notify: (body) => alerts.push(body) }
  );
  let manual;
  for (const expected of [0, 0, 0, 1, 1, 1, 1, 1, 2]) {
    send.mockClear();
    powerMonitor.emit("resume");
    if (step === 6) {
      await checks.checkFromTray();
      alerts.pop();
    }
    await setImmediate();
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledTimes(step === 3 ? 0 : 1)
    );
    expect(alerts).toHaveLength(expected);
    if (step === 2) {
      await checks.checkFromTray();
      manual = alerts.pop();
    }
  }
  expect(manual).toContain("offline");
  window.emit("closed");
});

it("opens the affected Skills after three interrupted scheduled checks", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  sandbox.github.publish("acme/tools", { files: pdfToolsFiles, private: true });
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (url.includes("/slides/branches/")) throw new Error("Offline");
    return request(url, init);
  };
  let now = Date.now();
  const { window, send } = testWindow();
  const destinations: unknown[] = [];
  registerWindowUpdateChecks(
    window,
    sandbox.launchEngine(undefined, () => now),
    {
      background: () => true,
      notify: (_body, destination) => destinations.push(destination),
    }
  );
  for (let i = 1; i <= 3; i++) {
    now += 15 * 60_000;
    powerMonitor.emit("resume");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(i));
  }
  window.emit("closed");
  expect(destinations).toMatchObject([
    { kind: "affected", skills: [{ name: "pdf-tools" }] },
  ]);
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
    ...sandbox.launchEngine(),
    checkForUpdatesIfDue,
    checkForUpdates: vi.fn<CoreEngine["checkForUpdates"]>(),
  });

  await vi.advanceTimersByTimeAsync(60_000);
  expect(checkForUpdatesIfDue).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).toHaveBeenCalledWith(checkFinished, completed);

  window.emit("closed");
  powerMonitor.emit("resume");
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(checkForUpdatesIfDue).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
