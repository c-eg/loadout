import { lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CoreEngine } from "./api";
import { renameWithTransientLockRetry } from "./storage/atomic-rename";
import { useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  pdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

const claudeCode = { id: "claude-code", name: "Claude Code" };
const cursor = { id: "cursor", name: "Cursor" };

const chartsFiles = {
  "SKILL.md": skillMarkdown("name: charts\ndescription: Draw charts."),
};

async function findClaudeCode(engine: CoreEngine) {
  return (await engine.listTargets()).find(({ id }) => id === "claude-code");
}

interface UnavailableTarget {
  // Makes Claude Code unavailable and returns an engine that sees it so.
  interrupt(): Promise<CoreEngine>;
  // Where Claude Code's copy of pdf-tools sits while it is unavailable.
  copyWhileUnavailable(): string;
  refusal: string | RegExp;
}

const claudeCopy = () => sandbox.skillFolderIn("claude-code", "pdf-tools");
const movedClaudeFolder = () => join(sandbox.homeDir, ".claude-moved");

const unavailableClaudeCode = {
  disabled: {
    async interrupt() {
      const engine = sandbox.launchEngine();
      await engine.setTargetEnabled("claude-code", false);
      return engine;
    },
    copyWhileUnavailable: claudeCopy,
    refusal: "Claude Code isn't enabled",
  },
  undetected: {
    async interrupt() {
      await renameWithTransientLockRetry(
        join(sandbox.homeDir, ".claude"),
        movedClaudeFolder(),
        { overwrite: "forbid" }
      );
      return sandbox.launchEngine();
    },
    copyWhileUnavailable: () =>
      join(movedClaudeFolder(), "skills", "pdf-tools"),
    refusal: "Claude Code isn't enabled",
  },
  "paused by a Skills Folder clash": {
    async interrupt() {
      return sandbox.launchEngineWithEnv({
        OPENCODE_CONFIG_DIR: join(sandbox.homeDir, ".claude"),
      });
    },
    copyWhileUnavailable: claudeCopy,
    refusal: "Claude Code and OpenCode both use",
  },
  "enabled while another Skills Folder overlaps loadout's data folder": {
    async interrupt() {
      await sandbox.installAiTool("cursor");
      await linkFolder(sandbox.dataDir, sandbox.skillsFolderOf("cursor"));
      return sandbox.launchEngine();
    },
    copyWhileUnavailable: claudeCopy,
    refusal: /overlaps.*data folder/,
  },
} satisfies Record<string, UnavailableTarget>;

describe("removing all Managed Skills from a Target", () => {
  it("deletes only Synced copies, keeping the Target enabled, every Managed Skill in the Library, Unmanaged Skills and other folders", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const drafts = await sandbox.seedTargetFolder("claude-code", "drafts", {
      "todo.txt": "later",
    });
    const engine = sandbox.launchEngine();

    const cleanup = await engine.removeManagedSkillsFromTarget({
      targetId: "claude-code",
    });

    expect(cleanup).toEqual({
      target: expect.objectContaining({
        ...claudeCode,
        enabled: true,
        managedSkillCount: 0,
      }),
      removedSkills: ["pdf-tools", "slides"],
      keptModifiedCopies: [],
    });
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["drafts", "notes"]);
    expect(await filesIn(notes)).toEqual({ "SKILL.md": "my notes Skill" });
    expect(await filesIn(drafts)).toEqual({ "todo.txt": "later" });
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
    const restarted = sandbox.launchEngine();
    expect(await restarted.listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [{ ...cursor, copy: "synced" }] },
      { name: "slides", activeTargets: [] },
    ]);
    expect(await findClaudeCode(restarted)).toMatchObject({
      enabled: true,
      managedSkillCount: 0,
    });
  });

  it("keeps and reports Modified copies, still managing them, and stops tracking Missing copies", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    const modifiedCopy = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      {
        "reference/forms.md": "# My own form notes",
      }
    );
    await removePath(sandbox.skillFolderIn("claude-code", "slides"));
    const engine = sandbox.launchEngine();

    const cleanup = await engine.removeManagedSkillsFromTarget({
      targetId: "claude-code",
    });

    expect(cleanup).toMatchObject({
      target: { enabled: true, managedSkillCount: 1 },
      removedSkills: ["slides"],
      keptModifiedCopies: ["pdf-tools"],
    });
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([
      "pdf-tools",
    ]);
    expect(await filesIn(modifiedCopy)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
    });
    expect(await engine.listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        activeTargets: [{ ...claudeCode, copy: "modified" }],
      },
      { name: "slides", activeTargets: [] },
    ]);
    expect(await engine.listUnmanagedSkills()).toEqual([]);
  });

  it("treats a copy replaced by a folder link as Modified, leaving the link and its files alone", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const copy = sandbox.skillFolderIn("claude-code", "pdf-tools");
    await removePath(copy);
    const personal = join(sandbox.rootDir, "personal");
    await mkdir(personal);
    await writeFile(join(personal, "SKILL.md"), pdfToolsFiles["SKILL.md"]);
    await writeFile(join(personal, "mine.md"), "mine");
    await linkFolder(personal, copy);

    const cleanup = await sandbox
      .launchEngine()
      .removeManagedSkillsFromTarget({ targetId: "claude-code" });

    expect(cleanup.keptModifiedCopies).toEqual(["pdf-tools"]);
    expect((await lstat(copy)).isSymbolicLink()).toBe(true);
    expect(await filesIn(personal)).toEqual({
      "SKILL.md": pdfToolsFiles["SKILL.md"],
      "mine.md": "mine",
    });
  });

  it.each(Object.entries(unavailableClaudeCode))(
    "refuses to touch a Target that is %s",
    async (_, { interrupt, copyWhileUnavailable, refusal }) => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
        "claude-code",
      ]);
      const engine = await interrupt();

      await expect(
        engine.removeManagedSkillsFromTarget({ targetId: "claude-code" })
      ).rejects.toThrow(refusal);
      expect(await filesIn(copyWhileUnavailable())).toEqual(pdfToolsFiles);
      expect(await findClaudeCode(engine)).toMatchObject({
        managedSkillCount: 1,
      });
    }
  );
});

describe("disabling a Target and cleaning up its Managed Skills", () => {
  it("deletes Synced copies and disables the Target, keeping Modified copies protected once it is enabled again", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    await sandbox.installSkill("acme/charts", chartsFiles, ["claude-code"]);
    const modifiedCopy = await sandbox.seedTargetFolder(
      "claude-code",
      "slides",
      {
        "notes.md": "mine",
      }
    );
    await removePath(sandbox.skillFolderIn("claude-code", "charts"));
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const engine = sandbox.launchEngine();

    const cleanup = await engine.removeManagedSkillsFromTarget({
      targetId: "claude-code",
      disableTarget: true,
    });

    expect(cleanup).toMatchObject({
      target: { ...claudeCode, enabled: false, managedSkillCount: 1 },
      removedSkills: ["charts", "pdf-tools"],
      keptModifiedCopies: ["slides"],
    });
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "slides"]);
    expect(await filesIn(notes)).toEqual({ "SKILL.md": "my notes Skill" });
    const restarted = sandbox.launchEngine();
    expect(await findClaudeCode(restarted)).toMatchObject({ enabled: false });

    await restarted.setTargetEnabled("claude-code", true);

    expect(await restarted.listLibrarySkills()).toMatchObject([
      { name: "charts", activeTargets: [] },
      { name: "pdf-tools", activeTargets: [] },
      { name: "slides", activeTargets: [{ ...claudeCode, copy: "modified" }] },
    ]);
    expect(await filesIn(modifiedCopy)).toEqual({
      ...slidesFiles,
      "notes.md": "mine",
    });
    await expect(
      restarted.setSkillActiveInTarget({
        skillName: "slides",
        targetId: "claude-code",
        active: false,
      })
    ).rejects.toThrow("won't delete");
  });

  it("disables a Target holding only Modified copies without deleting anything", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const modifiedCopy = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      {
        "notes.md": "mine",
      }
    );

    const cleanup = await sandbox.launchEngine().removeManagedSkillsFromTarget({
      targetId: "claude-code",
      disableTarget: true,
    });

    expect(cleanup).toMatchObject({
      target: { enabled: false, managedSkillCount: 1 },
      removedSkills: [],
      keptModifiedCopies: ["pdf-tools"],
    });
    expect(await filesIn(modifiedCopy)).toEqual({
      ...pdfToolsFiles,
      "notes.md": "mine",
    });
  });
});

describe("disabling a Target and keeping its files", () => {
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
    const refusal = "Claude Code isn't enabled";
    sandbox.github.publish("acme/charts", {
      files: {
        "SKILL.md": skillMarkdown("name: charts\ndescription: Draw charts."),
      },
    });
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: {
        ...pdfToolsFiles,
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Updated instructions."
        ),
      },
    });

    expect(disabled).toMatchObject({ enabled: false, managedSkillCount: 2 });
    const { skills } = await engine.previewSource("acme/charts");
    await expect(
      engine.installSkills([
        { source: skills[0]!.source, targetIds: ["claude-code"] },
      ])
    ).rejects.toThrow(refusal);
    await expect(
      engine.setSkillActiveInTarget({ ...slidesCopy, active: false })
    ).rejects.toThrow(refusal);
    await expect(engine.checkTargetCopy(slidesCopy)).rejects.toThrow(refusal);
    await expect(
      engine.restoreTargetCopy({ ...slidesCopy, overwriteModifiedCopy: true })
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
    expect(await engine.listUnmanagedSkills()).toEqual([]);
    expect(
      await engine.findUnmanagedCollisions(["notes"], ["claude-code"])
    ).toEqual([]);
    expect(await engine.removeSkillFromLibrary("slides")).toEqual({
      keptModifiedCopies: [],
    });
    expect(await filesIn(skillsFolder)).toEqual(before);
    expect(sandbox.openedFolders).toEqual([]);
  });
});
