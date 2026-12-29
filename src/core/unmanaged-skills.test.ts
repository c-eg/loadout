import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CoreEngine, UnmanagedSkillReference } from "./api";
import { renameWithTransientLockRetry } from "./storage/atomic-rename";
import { useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { pdfToolsFiles, skillMarkdown } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

const ignoresLetterCase =
  process.platform === "win32" || process.platform === "darwin";

const claudeCode = { id: "claude-code", name: "Claude Code" };
const cursor = { id: "cursor", name: "Cursor" };

describe("finding Unmanaged Skills", () => {
  it("lists every subfolder with a SKILL.md in an enabled Target that Loadout didn't install", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const claudeNotes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const cursorReview = await sandbox.seedTargetFolder("cursor", "review", {
      "SKILL.md": "my review Skill",
      "reference/checklist.md": "# Checklist",
    });
    const cursorNotes = await sandbox.seedTargetFolder("cursor", "notes", {
      "SKILL.md": "my notes Skill",
    });

    expect(
      (await sandbox.launchEngine().getLibraryOverview()).unmanagedSkills
    ).toEqual([
      { name: "notes", folder: claudeNotes, target: claudeCode },
      { name: "notes", folder: cursorNotes, target: cursor },
      { name: "review", folder: cursorReview, target: cursor },
    ]);
  });

  it("ignores folders that aren't Skills, loose files, and Claude Code's own synced folder", async () => {
    await sandbox.enableTargets("claude-code");
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    await sandbox.seedTargetFolder("claude-code", "drafts", {
      "README.md": "# Not a Skill",
    });
    await sandbox.seedTargetFolder("claude-code", "nested", {
      "inner/SKILL.md": "a Skill one level too deep",
    });
    await sandbox.seedTargetFolder("claude-code", "lowercase", {
      "skill.md": "not exactly SKILL.md",
    });
    await sandbox.seedTargetFolder("claude-code", "synced", {
      "SKILL.md": "owned by Claude Code",
      "team-skill/SKILL.md": "synced from claude.ai",
    });
    await writeFile(
      join(sandbox.skillsFolderOf("claude-code"), "stray.md"),
      "a loose file"
    );

    expect(
      (await sandbox.launchEngine().getLibraryOverview()).unmanagedSkills
    ).toEqual([{ name: "notes", folder: notes, target: claudeCode }]);
  });

  it("only looks inside enabled Targets", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installAiTool("cursor");
    await sandbox.seedTargetFolder("cursor", "notes", {
      "SKILL.md": "my notes Skill",
    });

    expect(
      (await sandbox.launchEngine().getLibraryOverview()).unmanagedSkills
    ).toEqual([]);
  });

  it("shows a copy left in a Target that was disabled during Remove from Library as Unmanaged once that Target is enabled again", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("cursor", false);
    await engine.removeSkillFromLibrary("pdf-tools");

    await engine.setTargetEnabled("cursor", true);

    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([
      {
        name: "pdf-tools",
        description: "Fill in and merge PDF forms.",
        folder: join(sandbox.skillsFolderOf("cursor"), "pdf-tools"),
        target: cursor,
      },
    ]);
  });
});

// Agrees to delete it as it is now.
async function deleteUnmanagedSkill(
  engine: CoreEngine,
  skill: UnmanagedSkillReference
) {
  const asked = await engine.removeUnmanagedSkill(skill);

  if (asked.kind !== "unmanaged-skill") {
    throw new Error("Deleted unasked.");
  }

  expect(
    await engine.removeUnmanagedSkill({
      ...skill,
      agreedVersion: asked.version,
    })
  ).toEqual({ kind: "removed" });
}

describe("acting on an Unmanaged Skill", () => {
  it("opens an Unmanaged Skill's folder in the OS file manager", async () => {
    await sandbox.enableTargets("claude-code");
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });

    await sandbox
      .launchEngine()
      .openUnmanagedSkillFolder({ targetId: "claude-code", name: "notes" });

    expect(sandbox.openedFolders).toEqual([notes]);
  });

  it("deletes an Unmanaged Skill's folder from disk, leaving everything else in the Target alone", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
      "reference/meetings.md": "# Meetings",
    });
    await sandbox.seedTargetFolder("claude-code", "review", {
      "SKILL.md": "my review Skill",
    });
    const engine = sandbox.launchEngine();

    await deleteUnmanagedSkill(engine, {
      targetId: "claude-code",
      name: "notes",
    });

    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["pdf-tools", "review"]);
    expect((await engine.getLibraryOverview()).unmanagedSkills).toMatchObject([
      { name: "review" },
    ]);
  });

  it("deletes only the link when an Unmanaged Skill's folder is linked from elsewhere", async () => {
    await sandbox.enableTargets("claude-code");
    const linkedFolder = join(sandbox.rootDir, "my-skills", "notes");
    await mkdir(linkedFolder, { recursive: true });
    // Described like any other, because the AI tool follows the link too.
    await writeFile(
      join(linkedFolder, "SKILL.md"),
      skillMarkdown("name: notes\ndescription: Take notes.")
    );
    const linkedFiles = await filesIn(linkedFolder);
    await mkdir(sandbox.skillsFolderOf("claude-code"), { recursive: true });
    const link = join(sandbox.skillsFolderOf("claude-code"), "notes");
    await linkFolder(linkedFolder, link);
    const engine = sandbox.launchEngine();
    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([
      {
        name: "notes",
        description: "Take notes.",
        folder: link,
        target: claudeCode,
      },
    ]);

    await deleteUnmanagedSkill(engine, {
      targetId: "claude-code",
      name: "notes",
    });

    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await filesIn(linkedFolder)).toEqual(linkedFiles);
  });

  it.each([
    { name: "pdf-tools", kind: "a managed copy" },
    { name: "drafts", kind: "a folder that isn't a Skill" },
    { name: "synced", kind: "Claude Code's own synced folder" },
    { name: "missing", kind: "a folder that doesn't exist" },
    { name: "..", kind: "the parent folder" },
    { name: "../skills", kind: "a path outside the Skills Folder" },
  ])(
    "refuses to open or remove $kind as an Unmanaged Skill",
    async ({ name }) => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
        "claude-code",
      ]);
      await sandbox.seedTargetFolder("claude-code", "drafts", {
        "README.md": "# Not a Skill",
      });
      await sandbox.seedTargetFolder("claude-code", "synced", {
        "SKILL.md": "owned by Claude Code",
      });
      const engine = sandbox.launchEngine();
      const reference = { targetId: "claude-code", name } as const;
      const message = `Claude Code has no Skill named ${name} from outside Loadout.`;

      await expect(engine.openUnmanagedSkillFolder(reference)).rejects.toThrow(
        message
      );
      await expect(engine.removeUnmanagedSkill(reference)).rejects.toThrow(
        message
      );

      expect(sandbox.openedFolders).toEqual([]);
      expect(
        (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
      ).toEqual(["drafts", "pdf-tools", "synced"]);
    }
  );

  it.skipIf(!ignoresLetterCase)(
    "still protects a managed copy and Claude Code's own synced folder after their letter case changes",
    async () => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
        "claude-code",
      ]);
      const skillsFolder = sandbox.skillsFolderOf("claude-code");
      await renameWithTransientLockRetry(
        join(skillsFolder, "pdf-tools"),
        join(skillsFolder, "PDF-Tools"),
        { overwrite: "replace" }
      );
      await sandbox.seedTargetFolder("claude-code", "Synced", {
        "SKILL.md": "owned by Claude Code",
      });
      await sandbox.seedTargetFolder("claude-code", "My-Notes", {
        "SKILL.md": "my notes Skill",
      });
      const engine = sandbox.launchEngine();

      const { skills, unmanagedSkills } = await engine.getLibraryOverview();
      expect(skills).toMatchObject([
        { activeTargets: [{ ...claudeCode, copy: "synced" }] },
      ]);
      expect(unmanagedSkills).toMatchObject([
        { name: "My-Notes", placementName: "my-notes" },
      ]);

      for (const name of ["PDF-Tools", "Synced"]) {
        await expect(
          engine.removeUnmanagedSkill({ targetId: "claude-code", name })
        ).rejects.toThrow(
          `Claude Code has no Skill named ${name} from outside Loadout.`
        );
      }

      expect((await readdir(skillsFolder)).toSorted()).toEqual([
        "My-Notes",
        "PDF-Tools",
        "Synced",
      ]);
    }
  );

  it.skipIf(ignoresLetterCase)(
    "treats a folder that differs only in letter case as its own Skill where the volume does",
    async () => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
        "claude-code",
      ]);

      for (const name of ["PDF-Tools", "Synced"]) {
        await sandbox.seedTargetFolder("claude-code", name, {
          "SKILL.md": "my own version",
        });
      }

      const engine = sandbox.launchEngine();

      expect((await engine.getLibraryOverview()).unmanagedSkills).toMatchObject(
        [{ name: "PDF-Tools" }, { name: "Synced" }]
      );
      expect(
        (await engine.getLibraryOverview()).unmanagedSkills[0]
      ).not.toHaveProperty("placementName");
      // The managed copy is gone, so nothing else answers to its name.
      await removePath(sandbox.skillFolderIn("claude-code", "pdf-tools"));
      await deleteUnmanagedSkill(engine, {
        targetId: "claude-code",
        name: "PDF-Tools",
      });
      expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([
        "Synced",
      ]);
    }
  );

  it("refuses to act on an Unmanaged Skill in a Target that isn't enabled", async () => {
    await sandbox.installAiTool("cursor");
    await sandbox.seedTargetFolder("cursor", "notes", {
      "SKILL.md": "my notes Skill",
    });

    await expect(
      sandbox
        .launchEngine()
        .removeUnmanagedSkill({ targetId: "cursor", name: "notes" })
    ).rejects.toThrow("Loadout isn't managing Skills for Cursor.");
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual(["notes"]);
  });
});
