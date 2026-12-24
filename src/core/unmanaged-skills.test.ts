import { lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CoreEngine, UnmanagedSkillReference } from "./api";
import { renameWithTransientLockRetry } from "./storage/atomic-rename";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  pdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

async function previewPdfTools() {
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  return previewOnlySkill(sandbox.launchEngine(), "acme/pdf-tools");
}

const ignoresLetterCase =
  process.platform === "win32" || process.platform === "darwin";

const claudeCode = { id: "claude-code", name: "Claude Code" };
const cursor = { id: "cursor", name: "Cursor" };
const unmanaged = {
  kind: "unmanaged-skill",
  version: expect.any(String) as string,
};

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
  if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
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
      for (const name of ["PDF-Tools", "Synced"])
        await expect(
          engine.removeUnmanagedSkill({ targetId: "claude-code", name })
        ).rejects.toThrow(
          `Claude Code has no Skill named ${name} from outside Loadout.`
        );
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
      for (const name of ["PDF-Tools", "Synced"])
        await sandbox.seedTargetFolder("claude-code", name, {
          "SKILL.md": "my own version",
        });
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

describe("placing a managed Skill where a same-named folder already exists", () => {
  it("reports every folder in the way of a new copy before anything is downloaded", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    await sandbox.seedTargetFolder("cursor", "drafts", { "todo.txt": "later" });
    await writeFile(join(sandbox.skillsFolderOf("cursor"), "notes"), "a file");
    // A link to a Skill can be replaced. Any other link stays in the way.
    const linked = await sandbox.seedTargetFolder("claude-code", "linked", {
      "SKILL.md": "linked from elsewhere",
    });
    await linkFolder(linked, sandbox.skillFolderIn("cursor", "linked"));
    const gone = await sandbox.seedTargetFolder("claude-code", "gone", {});
    await mkdir(gone);
    await linkFolder(gone, sandbox.skillFolderIn("cursor", "broken-link"));
    await removePath(gone);
    const engine = sandbox.launchEngine();

    expect(
      await engine.findPlacementConflicts(
        [
          "pdf-tools",
          "linked",
          "broken-link",
          "drafts",
          "notes",
          "synced",
          "slides",
          "charts",
        ],
        ["claude-code", "cursor"]
      )
    ).toEqual([
      { ...unmanaged, skillName: "pdf-tools", target: cursor },
      { ...unmanaged, skillName: "linked", target: claudeCode },
      { ...unmanaged, skillName: "linked", target: cursor },
      {
        kind: "blocked",
        skillName: "broken-link",
        target: cursor,
        explanation:
          "Cursor already has a link named broken-link that isn't a Skill, and Loadout won't overwrite it. Move or rename that link, then try again.",
      },
      {
        kind: "blocked",
        skillName: "drafts",
        target: cursor,
        explanation:
          "Cursor already has a folder named drafts that isn't a Skill, and Loadout won't overwrite it. Move or rename that folder, then try again.",
      },
      {
        kind: "blocked",
        skillName: "notes",
        target: cursor,
        explanation:
          "Cursor already has a file named notes that isn't a Skill, and Loadout won't overwrite it. Move or rename that file, then try again.",
      },
      {
        kind: "blocked",
        skillName: "synced",
        target: claudeCode,
        explanation:
          "Claude Code keeps its own synced folder in its Skills Folder, so Loadout can't place a Skill named synced there.",
      },
    ]);
  });

  it("won't install over a same-named Unmanaged Skill unless the user chooses to overwrite it", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const folder = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    const { source } = await previewPdfTools();
    const engine = sandbox.launchEngine();

    await expect(
      engine.installSkills([{ source, targetIds: ["claude-code", "cursor"] }])
    ).rejects.toThrow(
      "Cursor already has its own Skill named pdf-tools, and Loadout won't overwrite it unless you choose to."
    );
    expect(await filesIn(folder)).toEqual({ "SKILL.md": "my own version" });
    expect(await engine.listLibrarySkills()).toEqual([]);
    await expect(
      readdir(sandbox.skillsFolderOf("claude-code"))
    ).rejects.toThrow("ENOENT");
  });

  it("never overwrites a same-named folder that isn't a Skill, even when asked to", async () => {
    await sandbox.enableTargets("cursor");
    const folder = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "notes.md": "my notes",
    });
    const { source } = await previewPdfTools();
    const engine = sandbox.launchEngine();

    await expect(
      engine.installSkills([
        {
          source,
          targetIds: ["cursor"],
          replacing: { cursor: "any version" },
        },
      ])
    ).rejects.toThrow(
      "Cursor already has a folder named pdf-tools that isn't a Skill, and Loadout won't overwrite it. Move or rename that folder, then try again."
    );
    expect(await filesIn(folder)).toEqual({ "notes.md": "my notes" });
    expect(await engine.listLibrarySkills()).toEqual([]);
  });
});

describe("overwriting a same-named Unmanaged Skill the user chose to replace", () => {
  it("installs over the Unmanaged Skill and manages that copy from then on", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
      "extra.md": "only in my version",
    });
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(engine, "acme/pdf-tools");

    const [installed] = await engine.installSkills([
      {
        source,
        targetIds: ["cursor"],
        replacing: { cursor: await sandbox.versionOf("cursor", "pdf-tools") },
      },
    ]);

    expect(installed?.activeTargets).toEqual([{ ...cursor, copy: "synced" }]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "pdf-tools",
    ]);
    expect(
      await filesIn(join(sandbox.skillsFolderOf("cursor"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([]);
  });

  it("replaces a folder link to a Skill without touching the files it points to", async () => {
    await sandbox.enableTargets("cursor");
    const personal = await sandbox.seedTargetFolder("claude-code", "personal", {
      "SKILL.md": "my own version",
    });
    const link = sandbox.skillFolderIn("cursor", "pdf-tools");
    await mkdir(sandbox.skillsFolderOf("cursor"), { recursive: true });
    await linkFolder(personal, link);
    const { source } = await previewPdfTools();

    await sandbox.launchEngine().installSkills([
      {
        source,
        targetIds: ["cursor"],
        replacing: { cursor: await sandbox.versionOf("cursor", "pdf-tools") },
      },
    ]);

    expect((await lstat(link)).isSymbolicLink()).toBe(false);
    expect(await filesIn(link)).toEqual(pdfToolsFiles);
    expect(await filesIn(personal)).toEqual({ "SKILL.md": "my own version" });
  });

  it("puts the Unmanaged Skill back when the install fails after overwriting it", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const folder = await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    await writeFile(sandbox.skillsFolderOf("cursor"), "not a folder");
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(engine, "acme/pdf-tools");

    await expect(
      engine.installSkills([
        {
          source,
          targetIds: ["claude-code", "cursor"],
          replacing: {
            "claude-code": await sandbox.versionOf("claude-code", "pdf-tools"),
          },
        },
      ])
    ).rejects.toThrow(/EEXIST|ENOTDIR/);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([
      "pdf-tools",
    ]);
    expect(await filesIn(folder)).toEqual({ "SKILL.md": "my own version" });
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("turns a Skill on over a same-named Unmanaged Skill only when the user chooses to overwrite it", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const folder = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    const engine = sandbox.launchEngine();

    const turnOn = (replacing?: string) =>
      engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "cursor",
        active: true,
        replacing,
      });

    expect(await turnOn()).toEqual({
      kind: "unmanaged-skill",
      version: await sandbox.versionOf("cursor", "pdf-tools"),
    });
    expect(await filesIn(folder)).toEqual({ "SKILL.md": "my own version" });

    // It changed while the user was deciding, so they get to decide again.
    const seen = await sandbox.versionOf("cursor", "pdf-tools");
    await writeFile(join(folder, "notes.md"), "written since");
    const version = await sandbox.versionOf("cursor", "pdf-tools");
    expect(version).not.toBe(seen);
    expect(await turnOn(seen)).toEqual({ kind: "unmanaged-skill", version });
    expect(await filesIn(folder)).toEqual({
      "SKILL.md": "my own version",
      "notes.md": "written since",
    });

    const updated = await turnOn(version);

    expect(updated).toMatchObject({
      kind: "changed",
      skill: {
        activeTargets: [
          { ...claudeCode, copy: "synced" },
          { ...cursor, copy: "synced" },
        ],
      },
    });
    expect(await filesIn(folder)).toEqual(pdfToolsFiles);
    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([]);
  });
});

describe("protecting folders an AI Tool owns", () => {
  it("refuses to place a Skill named like Claude Code's own synced folder into Claude Code", async () => {
    await sandbox.enableTargets("claude-code");
    sandbox.github.publish("acme/synced", {
      files: {
        "SKILL.md": skillMarkdown("name: synced\ndescription: Syncs things."),
      },
    });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(engine, "acme/synced");

    await expect(
      engine.installSkills([{ source, targetIds: ["claude-code"] }])
    ).rejects.toThrow(
      "Claude Code keeps its own synced folder in its Skills Folder, so Loadout can't place a Skill named synced there."
    );
    expect(await engine.listLibrarySkills()).toEqual([]);
    await expect(
      readdir(sandbox.skillsFolderOf("claude-code"))
    ).rejects.toThrow("ENOENT");
  });
});
