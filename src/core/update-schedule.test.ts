import { join } from "node:path";
import { expect, it } from "vitest";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { useCoreSandbox } from "./testing/core-sandbox";
import { pdfToolsFiles, skillMarkdown } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = { ...pdfToolsFiles, guide: "new" };
const hour = 3_600_000;

it("doesn't write settings or history into a Skills Folder linked to loadout's data folder", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const engine = sandbox.launchEngine();
  const folder = sandbox.skillsFolderOf("cursor");
  await linkFolder(sandbox.dataDir, folder);
  const before = await filesIn(folder);
  await engine.checkForUpdatesIfDue();
  expect(await filesIn(folder)).toEqual(before);
  const settings = { frequency: "manual", autoApplyUpdates: false } as const;
  await expect(engine.setUpdateSettings(settings)).rejects.toThrow(
    /overlaps.*data folder/
  );
  expect(await filesIn(folder)).toEqual(before);
  await removePath(folder);
  await engine.setUpdateSettings(settings);
  expect(await sandbox.launchEngine().getUpdateSettings()).toEqual(settings);
});

it("auto-applies unrelated updates and remembers a renamed Skill's warning across restarts", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  await sandbox.installSkill(
    "acme/other",
    {
      "SKILL.md": skillMarkdown("name: other\ndescription: Original."),
    },
    []
  );
  sandbox.github.publish("acme/other", {
    files: {
      "SKILL.md": skillMarkdown("name: renamed\ndescription: Changed name."),
    },
  });
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  const engine = sandbox.launchEngine();
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  await engine.checkForUpdatesIfDue();
  expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
    {
      name: "other",
      description: "Original.",
      update: { kind: "unavailable", reason: expect.stringMatching(/renamed/) },
    },
    { name: "pdf-tools", source: { commitSha } },
  ]);
});

it("doesn't repeat a failed scheduled request on every focus or timer tick", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  let limited = true;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) =>
    limited
      ? Promise.resolve(new Response(null, { status: 429 }))
      : request(url, init);
  const engine = sandbox.launchEngine(undefined, () => now);
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(/rate limit/);
  now += 60_000;
  expect(await engine.checkForUpdatesIfDue()).toBe(false);
  limited = false;
  sandbox.github.publish(repository, { files: revised });
  await engine.checkForUpdates();
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
});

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
