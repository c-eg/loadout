import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { resetFsMocks } from "./testing/fs-mocks";
import { filesIn, removePath } from "./testing/folder-files";
import {
  pdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "./testing/skill-fixtures";
import {
  claudeCode,
  cursor,
  chartsFiles,
  findClaudeCode,
} from "./testing/claude-code-target";

vi.mock("node:fs/promises", async (importOriginal) => {
  const { mockFs } = await import("./testing/fs-mocks");

  return mockFs(await importOriginal());
});

afterEach(resetFsMocks);

function isSameOrInside(folder: string, candidate: unknown): boolean {
  const rel = relative(folder, String(candidate));

  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function isStrictlyInside(folder: string, candidate: unknown): boolean {
  const rel = relative(folder, String(candidate));

  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

const sandbox = useCoreSandbox();

describe("disabling a Target and keeping its files", () => {
  it("leaves a Target enabled when onlyIfEmpty is set and Managed Skills are placed", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const engine = sandbox.launchEngine();

    expect(
      await engine.setTargetEnabled("cursor", false, { onlyIfEmpty: true })
    ).toMatchObject({ id: "cursor", enabled: false });
    expect(
      await engine.setTargetEnabled("claude-code", false, { onlyIfEmpty: true })
    ).toMatchObject({
      id: "claude-code",
      enabled: true,
    });
    expect(await findClaudeCode(engine)).toMatchObject({ enabled: true });
  });
  it("disables a Target straight away when every copy there is already gone", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await removePath(sandbox.skillFolderIn("claude-code", "pdf-tools"));
    const target = await sandbox
      .launchEngine()
      .setTargetEnabled("claude-code", false, { onlyIfEmpty: true });
    expect(target).toMatchObject({ enabled: false });
  });

  it("never reads, changes, or deletes anything in its Skills Folder until it is enabled again", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    await sandbox.seedTargetFolder("claude-code", "slides", {
      "notes.md": "mine",
    });
    await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const engine = sandbox.launchEngine();
    const disabled = await engine.setTargetEnabled("claude-code", false);
    const skillsFolder = sandbox.skillsFolderOf("claude-code");
    const before = await filesIn(skillsFolder);
    const slidesCopy = {
      skillName: "slides",
      targetId: "claude-code",
    } as const;
    const notes = { targetId: "claude-code", name: "notes" } as const;
    const refusal = "Loadout isn't managing Skills for Claude Code.";
    sandbox.github.publish("acme/charts", { files: chartsFiles });
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: {
        ...pdfToolsFiles,
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Updated instructions."
        ),
      },
    });

    expect(disabled).toMatchObject({ enabled: false });
    vi.mocked(readFile).mockClear();
    vi.mocked(readdir).mockClear();
    vi.mocked(lstat).mockClear();
    vi.mocked(stat).mockClear();

    const { skills } = await engine.previewSource("acme/charts");
    await expect(
      engine.installSkills([
        { source: skills[0]!.source, targetIds: ["claude-code"] },
      ])
    ).rejects.toThrow(refusal);
    await expect(
      engine.setSkillActiveInTarget({ ...slidesCopy, active: false })
    ).rejects.toThrow(refusal);
    await expect(
      engine.restoreTargetCopy({ ...slidesCopy, agreedVersion: "any version" })
    ).rejects.toThrow(refusal);
    await expect(engine.stopManagingTargetCopy(slidesCopy)).rejects.toThrow(
      refusal
    );
    await expect(engine.removeUnmanagedSkill(notes)).rejects.toThrow(refusal);
    await expect(engine.openUnmanagedSkillFolder(notes)).rejects.toThrow(
      refusal
    );
    await engine.checkForUpdates();
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect(await engine.listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        description: "Updated instructions.",
        activeTargets: [
          { ...claudeCode, copy: "not-checked" },
          { ...cursor, copy: "synced" },
        ],
      },
      {
        name: "slides",
        activeTargets: [{ ...claudeCode, copy: "not-checked" }],
      },
    ]);
    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([]);
    expect(
      await engine.findPlacementConflicts(["notes"], ["claude-code"])
    ).toEqual([]);
    expect(await engine.removeSkillFromLibrary("slides")).toEqual({
      keptModifiedCopies: [],
    });

    expect(
      vi
        .mocked(readFile)
        .mock.calls.filter(([target]) => isSameOrInside(skillsFolder, target))
    ).toEqual([]);
    expect(
      vi
        .mocked(readdir)
        .mock.calls.filter(([target]) => isSameOrInside(skillsFolder, target))
    ).toEqual([]);
    expect(
      vi
        .mocked(lstat)
        .mock.calls.filter(([target]) => isStrictlyInside(skillsFolder, target))
    ).toEqual([]);
    expect(
      vi
        .mocked(stat)
        .mock.calls.filter(([target]) => isStrictlyInside(skillsFolder, target))
    ).toEqual([]);
    expect(await filesIn(skillsFolder)).toEqual(before);
    expect(sandbox.openedFolders).toEqual([]);
  });
});
