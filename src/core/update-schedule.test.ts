import { join } from "node:path";
import { expect, it } from "vitest";
import { filesIn } from "./testing/folder-files";
import { useCoreSandbox } from "./testing/core-sandbox";
import { pdfToolsFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = { ...pdfToolsFiles, guide: "new" };
const hour = 3_600_000;

it("honors turning off auto-apply while an update is downloading", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (url.startsWith("https://raw.githubusercontent.com/")) {
      await engine.setUpdateSettings({
        frequency: "daily",
        autoApplyUpdates: false,
      });
    }
    return request(url, init);
  };
  const engine = sandbox.launchEngine();
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  sandbox.github.publish(repository, { files: revised });
  await engine.checkForUpdatesIfDue();
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
});

it("auto-applies to the Library and Synced copies, keeping local edits flagged as Modified", async () => {
  await sandbox.enableTargets("cursor", "claude-code");
  await sandbox.installSkill(repository, pdfToolsFiles, [
    "cursor",
    "claude-code",
  ]);
  const edited = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
    notes: "mine",
  });
  const engine = sandbox.launchEngine();
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  await engine.checkForUpdatesIfDue();
  const [skill] = await sandbox.launchEngine().listLibrarySkills();
  expect(skill).toMatchObject({
    source: { commitSha },
    activeTargets: [
      { id: "claude-code", copy: "synced" },
      { id: "cursor", copy: "modified" },
    ],
  });
  expect(skill?.update).toBeUndefined();
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    revised
  );
  expect(
    await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
  ).toEqual(revised);
  expect(await filesIn(edited)).toEqual({ ...pdfToolsFiles, notes: "mine" });
});

it("suppresses scheduled checks in Manual but still auto-applies an explicit check when opted in", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
  await sandbox
    .launchEngine()
    .setUpdateSettings({ frequency: "manual", autoApplyUpdates: true });
  const engine = sandbox.launchEngine();
  await engine.setTargetEnabled("cursor", false);
  sandbox.github.publish(repository, { files: revised });
  const requests = sandbox.github.branchRequests.length;
  await engine.checkForUpdatesIfDue();
  expect(sandbox.github.branchRequests).toHaveLength(requests);
  await engine.checkForUpdates();
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    revised
  );
  expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
});

it("keeps a manual check fresh and its update actionable after a restart", async () => {
  const installed = await sandbox.installSkill(repository, pdfToolsFiles, []);
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  await sandbox.launchEngine(undefined, () => 0).checkForUpdates();
  const requests = sandbox.github.branchRequests.length;
  const reopened = sandbox.launchEngine(undefined, () => hour);
  await reopened.checkForUpdatesIfDue();
  expect(sandbox.github.branchRequests).toHaveLength(requests);
  expect((await reopened.listLibrarySkills())[0]?.update).toMatchObject({
    kind: "available",
    commitSha,
  });
  await reopened.openSkillChanges("pdf-tools", commitSha);
  expect(sandbox.openedUrls).toEqual([
    `https://github.com/acme/tools/compare/${installed.source.commitSha}...${commitSha}`,
  ]);
  await reopened.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect(
    (await sandbox.launchEngine().listLibrarySkills())[0]?.update
  ).toBeUndefined();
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
    await engine.checkForUpdatesIfDue();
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
