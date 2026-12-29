import { cp, lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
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
    await removePath(copy);
    await linkFolder(linkedFolder, copy);
    const engine = sandbox.launchEngine();

    expect(await engine.listLibrarySkills()).toMatchObject([
      { activeTargets: [{ ...claudeCode, copy: "modified" }] },
    ]);

    await engine.restoreTargetCopy({
      skillName: "pdf-tools",
      targetId: "claude-code",
      agreedVersion: await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      ),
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

  it("shows a copy deleted outside Loadout as Missing", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);

    await removePath(sandbox.skillFolderIn("cursor", "pdf-tools"));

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

  it("doesn't look inside a Target that isn't enabled", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("cursor", false);

    await removePath(sandbox.skillFolderIn("cursor", "pdf-tools"));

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

describe("replacing a Modified copy with the Library copy", () => {
  it("only does so when the user chooses to", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const modified = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      {
        "reference/forms.md": "# My own form notes",
        "reference/extra.md": "my extra notes",
      }
    );
    const engine = sandbox.launchEngine();

    const version = await sandbox.modifiedVersionIn("claude-code", "pdf-tools");

    function restore(agreedVersion?: string) {
      return engine.restoreTargetCopy({
        skillName: "pdf-tools",
        targetId: "claude-code",
        agreedVersion,
      });
    }

    expect(await restore()).toEqual({ kind: "modified-copy", version });
    expect(await filesIn(modified)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
      "reference/extra.md": "my extra notes",
    });

    expect(await restore(version)).toMatchObject({
      kind: "changed",
      skill: { activeTargets: [{ ...claudeCode, copy: "synced" }] },
    });
    expect(await filesIn(modified)).toEqual(pdfToolsFiles);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([
      "pdf-tools",
    ]);
  });

  it("re-copies a Missing copy when the Skill is turned on, alone or with others, even while offline", async () => {
    await sandbox.enableTargets("claude-code", "cursor");

    for (const target of ["claude-code", "cursor"] as const) {
      await sandbox.installAiTool(target);
    }

    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.github.close();
    const engine = sandbox.launchEngine();
    await removePath(sandbox.skillsFolderOf("claude-code"));
    await removePath(sandbox.skillsFolderOf("cursor"));

    expect(
      await engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: true,
      })
    ).toMatchObject({
      kind: "changed",
      skill: {
        activeTargets: [
          { ...claudeCode, copy: "synced" },
          { ...cursor, copy: "missing" },
        ],
      },
    });
    expect(
      await engine.turnOnSkills({
        targetId: "cursor",
        skillNames: ["pdf-tools"],
      })
    ).toEqual({ turnedOn: ["pdf-tools"], leftAlone: [] });

    for (const target of ["claude-code", "cursor"] as const) {
      expect(await filesIn(sandbox.skillFolderIn(target, "pdf-tools"))).toEqual(
        pdfToolsFiles
      );
    }
  });

  it("restores a Modified copy that no longer has a SKILL.md", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await removePath(
      join(sandbox.skillFolderIn("claude-code", "pdf-tools"), "SKILL.md")
    );

    await sandbox.launchEngine().restoreTargetCopy({
      skillName: "pdf-tools",
      targetId: "claude-code",
      agreedVersion: await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      ),
    });

    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("refuses for a Skill that isn't active in that Target", async () => {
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
    const modified = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
    });
    const engine = sandbox.launchEngine();

    const updated = await engine.stopManagingTargetCopy({
      skillName: "pdf-tools",
      targetId: "cursor",
    });

    expect(updated.activeTargets).toEqual([{ ...claudeCode, copy: "synced" }]);
    expect(await filesIn(modified)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
    });
    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([
      {
        name: "pdf-tools",
        description: "Fill in and merge PDF forms.",
        folder: modified,
        target: cursor,
      },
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
    const modified = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      {
        "reference/forms.md": "# My own form notes",
      }
    );
    const engine = sandbox.launchEngine();
    const version = await sandbox.modifiedVersionIn("claude-code", "pdf-tools");

    expect(
      await engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: false,
      })
    ).toEqual({ kind: "modified-copy", version });
    expect(await filesIn(modified)).toEqual({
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
      agreedVersion: version,
    });

    expect(updated).toMatchObject({
      kind: "changed",
      skill: { activeTargets: [] },
    });
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });

  it("turns a Missing copy off cleanly", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await removePath(sandbox.skillFolderIn("cursor", "pdf-tools"));

    const updated = await sandbox.launchEngine().setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "cursor",
      active: false,
    });

    expect(updated).toMatchObject({
      kind: "changed",
      skill: { activeTargets: [{ ...claudeCode, copy: "synced" }] },
    });
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
    expect(
      (await sandbox.launchEngine().getLibraryOverview()).unmanagedSkills
    ).toEqual([]);
  });
});

describe("removing a Skill whose copies drifted from the Library", () => {
  it("deletes the Synced copies but keeps a Modified copy on disk as an Unmanaged Skill", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const modified = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
    });
    const engine = sandbox.launchEngine();

    const removal = await engine.removeSkillFromLibrary("pdf-tools");

    expect(removal).toEqual({ keptModifiedCopies: [cursor] });
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await filesIn(modified)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
    });
    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([
      {
        name: "pdf-tools",
        description: "Fill in and merge PDF forms.",
        folder: modified,
        target: cursor,
      },
    ]);
  });
});
