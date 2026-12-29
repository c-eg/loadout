import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { pdfToolsFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = { ...pdfToolsFiles, guide: "new" };
const hour = 3_600_000;

it.each([
  "{",
  "null",
  '{"frequency":"often","autoApplyUpdates":true}',
  '{"frequency":"daily","autoApplyUpdates":"yes"}',
])(
  "recovers from damaged settings (%s) without silently applying updates",
  async (corrupt) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    await writeFile(join(sandbox.dataDir, "update-settings.json"), corrupt);
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe(
      "available"
    );
    expect(await engine.getUpdateSettings()).toEqual({
      frequency: "daily",
      autoApplyUpdates: false,
    });
    const choice = { frequency: "manual", autoApplyUpdates: false } as const;
    await engine.setUpdateSettings(choice);
    expect(await sandbox.launchEngine().getUpdateSettings()).toEqual(choice);
  }
);

it("keeps invalid or absent Windows preferences off and preserves valid independent choices", async () => {
  const path = join(sandbox.dataDir, "window-settings.json");
  const off = {
    startWithWindows: false,
    minimiseToTray: false,
    closeToTray: false,
  };
  await sandbox.launchEngine().setWindowSettings(off);
  await writeFile(path, "{");
  expect(await sandbox.launchEngine().getWindowSettings()).toEqual(off);
  await writeFile(
    path,
    JSON.stringify({ startWithWindows: "true", closeToTray: true })
  );
  expect(await sandbox.launchEngine().getWindowSettings()).toEqual({
    ...off,
    closeToTray: true,
  });
});

it("defaults to daily checks without auto-apply and remembers both choices across restarts", async () => {
  const engine = sandbox.launchEngine();
  expect(await engine.getUpdateSettings()).toEqual({
    frequency: "daily",
    autoApplyUpdates: false,
  });
  await engine.setUpdateSettings({ frequency: "6h", autoApplyUpdates: true });
  expect(await sandbox.launchEngine().getUpdateSettings()).toEqual({
    frequency: "6h",
    autoApplyUpdates: true,
  });
});

it("forgets a change to the default settings that was never saved", async () => {
  const engine = sandbox.launchEngine();
  (await engine.getUpdateSettings()).autoApplyUpdates = true;
  (await engine.getWindowSettings()).closeToTray = true;
  expect(await engine.getUpdateSettings()).toMatchObject({
    autoApplyUpdates: false,
  });
  expect(await engine.getWindowSettings()).toMatchObject({
    closeToTray: false,
  });
});

it.each([
  ["daily", 24],
  ["6h", 6],
] as const)(
  "checks once at the %s boundary even when focus, wake and timer coincide",
  async (frequency, hours) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    await engine.setUpdateSettings({ frequency, autoApplyUpdates: false });
    await engine.checkForUpdates();
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    const initial = sandbox.github.branchRequests.length;
    now = hours * hour - 1;
    await engine.checkForUpdatesIfDue();
    expect(sandbox.github.branchRequests).toHaveLength(initial);
    now++;
    await Promise.all([
      engine.checkForUpdatesIfDue(),
      engine.checkForUpdatesIfDue(),
      engine.checkForUpdatesIfDue(),
    ]);
    expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
    expect((await engine.listLibrarySkills())[0]?.update).toMatchObject({
      kind: "available",
      commitSha,
    });
  }
);
