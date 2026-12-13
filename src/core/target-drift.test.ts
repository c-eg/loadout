import { cp, lstat, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder } from "./testing/folder-files";
import { pdfToolsFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

const claudeCode = { id: "claude-code", name: "Claude Code" };
const cursor = { id: "cursor", name: "Cursor" };

describe("checking Target copies against the Library", () => {
  it("shows a managed copy as Synced until a real file inside it is edited, then as Modified", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const engine = sandbox.launchEngine();
    expect(await engine.listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [{ ...claudeCode, copy: "synced" }] },
    ]);

    await writeFile(
      join(
        sandbox.skillFolderIn("claude-code", "pdf-tools"),
        "reference",
        "forms.md"
      ),
      "# My own form notes"
    );

    expect(await engine.listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        activeTargets: [{ ...claudeCode, copy: "modified" }],
      },
    ]);
  });

  it("keeps a copy Synced when Finder or Explorer adds .DS_Store or Thumbs.db files to it", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);

    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      ".DS_Store": "Finder view settings",
      "Thumbs.db": "Explorer thumbnails",
      "reference/.DS_Store": "Finder view settings",
      "reference/Thumbs.db": "Explorer thumbnails",
    });

    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [{ ...claudeCode, copy: "synced" }] },
    ]);
  });

  it("shows a copy replaced by a folder link as Modified, even when the linked files match", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const copy = sandbox.skillFolderIn("claude-code", "pdf-tools");
    const linkedFolder = join(sandbox.rootDir, "my-pdf-tools");
    await cp(copy, linkedFolder, { recursive: true });
    await rm(copy, { recursive: true });
    await linkFolder(linkedFolder, copy);
    const engine = sandbox.launchEngine();

    expect(await engine.listLibrarySkills()).toMatchObject([
      { activeTargets: [{ ...claudeCode, copy: "modified" }] },
    ]);

    await engine.restoreTargetCopy({
      skillName: "pdf-tools",
      targetId: "claude-code",
      overwriteModifiedCopy: true,
    });

    expect((await lstat(copy)).isSymbolicLink()).toBe(false);
    expect(await filesIn(copy)).toEqual(pdfToolsFiles);
    expect(await filesIn(linkedFolder)).toEqual(pdfToolsFiles);
  });

  it("shows a copy with a folder link added inside it as Modified", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const sharedNotes = join(sandbox.rootDir, "shared-notes");
    await mkdir(sharedNotes);
    await linkFolder(
      sharedNotes,
      join(sandbox.skillFolderIn("claude-code", "pdf-tools"), "notes")
    );

    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { activeTargets: [{ ...claudeCode, copy: "modified" }] },
    ]);
  });

  it("shows a copy deleted outside loadout as Missing", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);

    await rm(sandbox.skillFolderIn("cursor", "pdf-tools"), { recursive: true });

    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        activeTargets: [
          { ...claudeCode, copy: "synced" },
          { ...cursor, copy: "missing" },
        ],
      },
    ]);
  });

  it("checks a single copy on demand", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const engine = sandbox.launchEngine();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
    });

    expect(
      await engine.checkTargetCopy({
        skillName: "pdf-tools",
        targetId: "claude-code",
      })
    ).toBe("synced");
    expect(
      await engine.checkTargetCopy({
        skillName: "pdf-tools",
        targetId: "cursor",
      })
    ).toBe("modified");
  });

  it("doesn't look inside a Target that isn't enabled", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("cursor", false);

    await rm(sandbox.skillFolderIn("cursor", "pdf-tools"), { recursive: true });

    expect(await engine.listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        activeTargets: [
          { ...claudeCode, copy: "synced" },
          { ...cursor, copy: "not-checked" },
        ],
      },
    ]);
  });
});

describe("restoring a Target copy from the Library", () => {
  it("overwrites a Modified copy with the Library copy only when the user chooses to", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const edited = await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
      "reference/extra.md": "my extra notes",
    });
    const engine = sandbox.launchEngine();

    await expect(
      engine.restoreTargetCopy({
        skillName: "pdf-tools",
        targetId: "claude-code",
      })
    ).rejects.toThrow(
      "Claude Code's copy of pdf-tools has changes made outside loadout, and loadout won't overwrite them unless you choose to."
    );
    expect(await filesIn(edited)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
      "reference/extra.md": "my extra notes",
    });

    const restored = await engine.restoreTargetCopy({
      skillName: "pdf-tools",
      targetId: "claude-code",
      overwriteModifiedCopy: true,
    });

    expect(restored.activeTargets).toEqual([{ ...claudeCode, copy: "synced" }]);
    expect(await filesIn(edited)).toEqual(pdfToolsFiles);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([
      "pdf-tools",
    ]);
  });

  it("re-copies a Missing copy from the Library, even while offline", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await rm(sandbox.skillFolderIn("cursor", "pdf-tools"), { recursive: true });
    await sandbox.github.close();

    const restored = await sandbox.launchEngine().restoreTargetCopy({
      skillName: "pdf-tools",
      targetId: "cursor",
    });

    expect(restored.activeTargets).toEqual([
      { ...claudeCode, copy: "synced" },
      { ...cursor, copy: "synced" },
    ]);
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });

  it("restores a Missing copy after the Target's whole Skills Folder was deleted", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await rm(sandbox.skillsFolderOf("claude-code"), { recursive: true });
    const engine = sandbox.launchEngine();
    expect(await engine.listLibrarySkills()).toMatchObject([
      { activeTargets: [{ ...claudeCode, copy: "missing" }] },
    ]);

    await engine.restoreTargetCopy({
      skillName: "pdf-tools",
      targetId: "claude-code",
    });

    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("restores a Modified copy that no longer has a SKILL.md", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await rm(
      join(sandbox.skillFolderIn("claude-code", "pdf-tools"), "SKILL.md")
    );

    await sandbox.launchEngine().restoreTargetCopy({
      skillName: "pdf-tools",
      targetId: "claude-code",
      overwriteModifiedCopy: true,
    });

    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("refuses to restore a Skill that isn't active in that Target", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);

    await expect(
      sandbox.launchEngine().restoreTargetCopy({
        skillName: "pdf-tools",
        targetId: "cursor",
      })
    ).rejects.toThrow("pdf-tools isn't active in Cursor.");
    await expect(readdir(sandbox.skillsFolderOf("cursor"))).rejects.toThrow(
      "ENOENT"
    );
  });
});

describe("keeping a local copy", () => {
  it("stops managing a Modified copy, leaving its files as they are as an Unmanaged Skill", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const edited = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
    });
    const engine = sandbox.launchEngine();

    const updated = await engine.stopManagingTargetCopy({
      skillName: "pdf-tools",
      targetId: "cursor",
    });

    expect(updated.activeTargets).toEqual([{ ...claudeCode, copy: "synced" }]);
    expect(await filesIn(edited)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
    });
    expect(await engine.listUnmanagedSkills()).toEqual([
      { name: "pdf-tools", folder: edited, target: cursor },
    ]);
    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [{ ...claudeCode, copy: "synced" }] },
    ]);
  });
});

describe("turning a Skill off in a Target whose copy drifted", () => {
  it("won't delete a Modified copy unless the user chooses to", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const edited = await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
    });
    const engine = sandbox.launchEngine();

    await expect(
      engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: false,
      })
    ).rejects.toThrow(
      "Claude Code's copy of pdf-tools has changes made outside loadout, and loadout won't delete them unless you choose to."
    );
    expect(await filesIn(edited)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
    });
    expect(await engine.listLibrarySkills()).toMatchObject([
      { activeTargets: [{ ...claudeCode, copy: "modified" }] },
    ]);

    const updated = await engine.setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "claude-code",
      active: false,
      deleteModifiedCopy: true,
    });

    expect(updated.activeTargets).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });

  it("turns a Missing copy off cleanly", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await rm(sandbox.skillFolderIn("cursor", "pdf-tools"), { recursive: true });

    const updated = await sandbox.launchEngine().setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "cursor",
      active: false,
    });

    expect(updated.activeTargets).toEqual([{ ...claudeCode, copy: "synced" }]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
    expect(await sandbox.launchEngine().listUnmanagedSkills()).toEqual([]);
  });
});

describe("removing a Skill whose copies drifted from the Library", () => {
  it("deletes the Synced copies but keeps a Modified copy on disk as an Unmanaged Skill", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const edited = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
    });
    const engine = sandbox.launchEngine();

    const removal = await engine.removeSkillFromLibrary("pdf-tools");

    expect(removal).toEqual({ keptModifiedCopies: [cursor] });
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await filesIn(edited)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
    });
    expect(await engine.listUnmanagedSkills()).toEqual([
      { name: "pdf-tools", folder: edited, target: cursor },
    ]);
  });
});
