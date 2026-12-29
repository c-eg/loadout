import { join } from "node:path";
import { expect, it } from "vitest";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { useCoreSandbox } from "./testing/core-sandbox";
import { pdfToolsFiles, skillMarkdown } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = { ...pdfToolsFiles, guide: "new" };
const minute = 60_000;

it.each(["contains", "inside", "same"] as const)(
  "protects the profile when a linked Skills Folder overlaps it (%s) during a rate limit",
  async (relation) => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const folder = sandbox.skillsFolderOf("cursor");
    const location = {
      contains: sandbox.rootDir,
      inside: join(sandbox.dataDir, "library"),
      same: sandbox.dataDir,
    };
    await linkFolder(location[relation], folder);

    try {
      const before = await filesIn(sandbox.dataDir);
      sandbox.github.simulateRateLimit();
      const engine = sandbox.launchEngine();
      await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
      expect(await engine.getUpdateCheckState()).toMatchObject({
        reason: "github",
      });
      await engine.recordCheckAlerts({
        trigger: "scheduled",
        result: { kind: "error", message: "Rate limited" },
        shown: false,
      });
      await expect(
        engine.setWindowSettings({
          startWithWindows: true,
          minimiseToTray: false,
          closeToTray: false,
        })
      ).rejects.toThrow(/overlaps.*data folder/);
      expect(await filesIn(sandbox.dataDir)).toEqual(before);
    } finally {
      await removePath(folder);
    }
  }
);

it("doesn't write settings or history into a Skills Folder linked to Loadout's data folder", async () => {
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
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({
    kind: "completed",
    checked: 1,
    applied: 1,
    available: 0,
    unavailable: 1,
    skills: expect.arrayContaining([
      expect.objectContaining({
        name: "other",
        unavailableReason: expect.stringMatching(/renamed/),
      }),
    ]),
  });
  expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
    {
      name: "other",
      description: "Original.",
      update: { kind: "unavailable", reason: expect.stringMatching(/renamed/) },
    },
    { name: "pdf-tools", source: { commitSha } },
  ]);
});

it("retries an interrupted auto-apply download without waiting a day", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised });
  let now = 0;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) =>
    now === 0 && url.startsWith("https://raw.githubusercontent.com/")
      ? Promise.resolve(new Response(null, { status: 503 }))
      : request(url, init);
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(/503/);
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
  now = 15 * minute;
  await engine.checkForUpdatesIfDue();
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    revised
  );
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
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({
    kind: "completed",
    checked: 1,
    applied: 0,
    available: 1,
    unavailable: 0,
    skills: [{ availableCommitSha: commitSha }],
  });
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
  const modified = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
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
  expect(await filesIn(modified)).toEqual({ ...pdfToolsFiles, notes: "mine" });
});

it("only checks on request in Manual and catches up a disabled Target offline after auto-apply", async () => {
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
  await sandbox.github.close();
  await sandbox.launchEngine().setTargetEnabled("cursor", true);
  expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
    revised
  );
});
