import { chmod, lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn } from "./testing/folder-files";
import { pdfToolsFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

const claudeCode = { id: "claude-code", name: "Claude Code", copy: "synced" };
const cursor = { id: "cursor", name: "Cursor", copy: "synced" };

describe("turning a managed Skill on or off per Target", () => {
  it("turns a Skill off in one Target by deleting only that Target's managed copy", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);

    const updated = await sandbox.launchEngine().setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "cursor",
      active: false,
    });

    expect(updated).toMatchObject({
      kind: "changed",
      skill: { activeTargets: [claudeCode] },
    });
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
    expect(
      await filesIn(join(sandbox.skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [claudeCode] },
    ]);
  });

  it("turns a Skill on in another Target by copying it from the Library, even while offline", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.github.close();

    const updated = await sandbox.launchEngine().setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "cursor",
      active: true,
    });

    expect(updated).toMatchObject({
      kind: "changed",
      skill: { activeTargets: [claudeCode, cursor] },
    });
    expect(
      await filesIn(join(sandbox.skillsFolderOf("cursor"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [claudeCode, cursor] },
    ]);
  });

  it("keeps a Skill parked in the Library after it is turned off in its last Target, ready to turn back on", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.launchEngine().setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "claude-code",
      active: false,
    });

    const restarted = sandbox.launchEngine();
    expect(await restarted.listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [] },
    ]);
    await restarted.setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "claude-code",
      active: true,
    });

    expect(
      await filesIn(join(sandbox.skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("leaves a Target's copy as it is when the Skill is already on or off there", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const engine = sandbox.launchEngine();

    const alreadyOn = await engine.setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "claude-code",
      active: true,
    });
    const alreadyOff = await engine.setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "cursor",
      active: false,
    });

    for (const unchanged of [alreadyOn, alreadyOff]) {
      expect(unchanged).toMatchObject({
        kind: "changed",
        skill: { activeTargets: [claudeCode] },
      });
    }

    expect(
      await filesIn(join(sandbox.skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("refuses to change a Skill that isn't in the Library", async () => {
    await sandbox.enableTargets("claude-code");

    await expect(
      sandbox.launchEngine().setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: true,
      })
    ).rejects.toThrow("There's no Skill named pdf-tools in your Library.");
  });

  it("never touches a Target's copy once that Target is disabled", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("claude-code", false);

    await expect(
      engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: false,
      })
    ).rejects.toThrow("Loadout isn't managing Skills for Claude Code.");
    expect(
      await filesIn(join(sandbox.skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("refuses to turn a Skill on in a Target paused by a Skills Folder clash", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const clashingEngine = sandbox.launchEngineWithOpenCodeClash("claude-code");

    await expect(
      clashingEngine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: true,
      })
    ).rejects.toThrow("Claude Code and OpenCode both use");
    await expect(
      readdir(sandbox.skillsFolderOf("claude-code"))
    ).rejects.toThrow("ENOENT");
  });

  it.skipIf(process.platform === "win32")(
    "keeps scripts executable when copying a Skill from the Library",
    async () => {
      await sandbox.enableTargets("claude-code", "cursor");
      await sandbox.installSkill(
        "acme/pdf-tools",
        {
          ...pdfToolsFiles,
          "scripts/fill.sh": {
            content: "#!/bin/sh\necho fill",
            executable: true,
          },
        },
        ["claude-code"]
      );

      await sandbox.launchEngine().setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "cursor",
        active: true,
      });

      const placedSkill = join(sandbox.skillsFolderOf("cursor"), "pdf-tools");
      const userExecuteBit = 0o100;
      expect(
        (await lstat(join(placedSkill, "scripts", "fill.sh"))).mode &
          userExecuteBit
      ).toBe(userExecuteBit);
      expect(
        (await lstat(join(placedSkill, "SKILL.md"))).mode & userExecuteBit
      ).toBe(0);
    }
  );
});

describe("removing a Skill from the Library", () => {
  it("deletes the Skill from the Library and its managed copies from enabled Targets, leaving other folders alone", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.seedTargetFolder("cursor", "notes", {
      "SKILL.md": "my own notes Skill",
    });

    await sandbox.launchEngine().removeSkillFromLibrary("pdf-tools");

    const restarted = sandbox.launchEngine();
    expect(await restarted.listLibrarySkills()).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual(["notes"]);
    const { source, libraryStatus } = await previewOnlySkill(
      restarted,
      "acme/pdf-tools"
    );
    expect(libraryStatus).toEqual({ kind: "not-in-library" });
    expect(
      await restarted.installSkills([{ source, targetIds: ["claude-code"] }])
    ).toMatchObject([{ name: "pdf-tools", activeTargets: [claudeCode] }]);
  });

  it("removes a parked Skill that isn't active in any AI tool", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);

    await sandbox.launchEngine().removeSkillFromLibrary("pdf-tools");

    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
  });

  it("leaves the copy in a Target that is no longer enabled untouched", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("cursor", false);

    await engine.removeSkillFromLibrary("pdf-tools");

    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(
      await filesIn(join(sandbox.skillsFolderOf("cursor"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps the Skill usable in the Library when one of its Target copies can't be deleted",
    async () => {
      await sandbox.enableTargets("claude-code", "cursor");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
        "claude-code",
        "cursor",
      ]);
      const lockedFolder = sandbox.skillsFolderOf("cursor");
      const readOnly = 0o555;
      const writable = 0o755;
      const engine = sandbox.launchEngine();
      await chmod(lockedFolder, readOnly);

      try {
        await expect(
          engine.removeSkillFromLibrary("pdf-tools")
        ).rejects.toThrow(/EACCES|EPERM/);
      } finally {
        await chmod(lockedFolder, writable);
      }

      expect(await engine.listLibrarySkills()).toMatchObject([
        { name: "pdf-tools" },
      ]);
      await engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: false,
      });
      await engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: true,
      });
      expect(
        await filesIn(join(sandbox.skillsFolderOf("claude-code"), "pdf-tools"))
      ).toEqual(pdfToolsFiles);
    },
    10_000
  );

  it("refuses to remove a Skill that isn't in the Library", async () => {
    await expect(
      sandbox.launchEngine().removeSkillFromLibrary("pdf-tools")
    ).rejects.toThrow("There's no Skill named pdf-tools in your Library.");
  });
});
