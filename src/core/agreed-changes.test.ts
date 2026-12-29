import {
  mkdir,
  readdir,
  // oxlint-disable-next-line no-restricted-imports -- Only read as the mock below.
  rename,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox, type SandboxTargetId } from "./testing/core-sandbox";
import { resetFsMocks } from "./testing/fs-mocks";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { pdfToolsFiles, revisedPdfToolsFiles } from "./testing/skill-fixtures";
import {
  modifiedCopies,
  repository,
  claudeCopy,
  localChange,
  realFs,
  copyState,
} from "./testing/modified-copies";

vi.mock("node:fs/promises", async (importOriginal) => {
  const { mockFs } = await import("./testing/fs-mocks");

  return mockFs(await importOriginal());
});

afterEach(resetFsMocks);

const sandbox = useCoreSandbox();
const { claudeFolder, libraryFolder, installCopies, prepareLinkedFolders } =
  modifiedCopies(sandbox);

describe("an answer that deletes files", () => {
  const changes: Record<string, (folder: string) => Promise<unknown>> = {
    "a new file": (folder) => writeFile(join(folder, "later.md"), "later"),
    "a new empty folder": (folder) => mkdir(join(folder, "drafts")),
    // A restored backup or a synced folder can keep both.
    "a file with the same size and time": async (folder) => {
      const file = join(folder, "notes.md");
      const { atime, mtime } = await stat(file);
      await writeFile(file, "MINE");
      await utimes(file, atime, mtime);
    },
    "a link that leads elsewhere": async (folder) => {
      const link = join(folder, "shared");
      await removePath(link);
      await linkFolder(join(sandbox.rootDir, "two"), link);
    },
    "a new link named like one of the OS's own files": (folder) =>
      linkFolder(
        join(sandbox.rootDir, "two"),
        join(folder, process.platform === "win32" ? "desktop.ini" : ".DS_Store")
      ),
    "different files under the same name": async (folder) => {
      await removePath(folder);
      await mkdir(folder);
      await writeFile(join(folder, "SKILL.md"), "someone else's");
    },
  };

  it.each(Object.entries(changes))(
    "doesn't cover %s, so Loadout asks again",
    async (_, change) => {
      const { engine, notes } = await prepareLinkedFolders();
      const seen = await sandbox.modifiedVersionIn("claude-code", "pdf-tools");
      const reference = { targetId: "claude-code", name: "notes" } as const;
      const asked = await engine.removeUnmanagedSkill(reference);

      if (asked.kind !== "unmanaged-skill") {
        throw new Error("Deleted unasked.");
      }

      await change(claudeFolder());
      await change(notes);
      const before = await filesIn(sandbox.skillsFolderOf("claude-code"));
      const version = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
      expect(version).not.toBe(seen);

      const askAgain = { kind: "modified-copy", version };
      expect(
        await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion: seen })
      ).toEqual(askAgain);
      expect(
        await engine.setSkillActiveInTarget({
          ...claudeCopy,
          active: false,
          agreedVersion: seen,
        })
      ).toEqual(askAgain);
      expect(
        await engine.removeUnmanagedSkill({
          ...reference,
          agreedVersion: asked.version,
        })
      ).toEqual({
        kind: "unmanaged-skill",
        version: expect.not.stringMatching(asked.version),
      });

      expect(await filesIn(sandbox.skillsFolderOf("claude-code"))).toEqual(
        before
      );
      expect(await copyState(engine, "claude-code")).toBe("modified");
    }
  );

  it("doesn't cover edits saved as the folder is moved aside", async () => {
    await installCopies({ modifiedIn: ["claude-code"] });
    const engine = sandbox.launchEngine();
    const agreedVersion = await sandbox.modifiedVersionIn(
      "claude-code",
      "pdf-tools"
    );
    const { rename: move } = await realFs();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === claudeFolder()) {
        await writeFile(join(claudeFolder(), "later.md"), "later");
      }

      return move(from, to);
    });

    expect(
      await engine.setSkillActiveInTarget({
        ...claudeCopy,
        active: false,
        agreedVersion,
      })
    ).toMatchObject({ kind: "modified-copy" });
    expect(await filesIn(claudeFolder())).toEqual({
      ...pdfToolsFiles,
      ...localChange,
      "later.md": "later",
    });
  });

  it("doesn't cover a newer version arriving in the Library", async () => {
    await installCopies({ modifiedIn: ["claude-code"] });
    await sandbox.installAiTool("codex");
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("codex", true);
    await sandbox.seedTargetFolder("codex", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    const agreedVersion = await sandbox.modifiedVersionIn(
      "claude-code",
      "pdf-tools"
    );
    const own = await sandbox.versionOf("codex", "pdf-tools");
    sandbox.github.publish(repository, { files: revisedPdfToolsFiles });
    await engine.setUpdateSettings({
      frequency: "daily",
      autoApplyUpdates: true,
    });
    expect(await engine.checkForUpdatesIfDue()).toMatchObject({ applied: 1 });

    expect(
      await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion })
    ).toMatchObject({ kind: "modified-copy" });
    expect(
      await engine.turnOnSkills({
        targetId: "codex",
        skillNames: ["pdf-tools"],
        replacing: [{ skillName: "pdf-tools", version: own }],
      })
    ).toMatchObject({
      turnedOn: [],
      leftAlone: [{ kind: "unmanaged-skill", skillName: "pdf-tools" }],
    });
    expect(await filesIn(sandbox.skillFolderIn("codex", "pdf-tools"))).toEqual({
      "SKILL.md": "my own version",
    });
  });

  it("only gets the version it was told about, not one changed by hand in the Library", async () => {
    await installCopies({ modifiedIn: ["claude-code"] });
    const engine = sandbox.launchEngine();
    const agreedVersion = await sandbox.modifiedVersionIn(
      "claude-code",
      "pdf-tools"
    );
    await writeFile(join(libraryFolder(), "by-hand.md"), "surprise");
    await expect(
      engine.restoreTargetCopy({ ...claudeCopy, agreedVersion })
    ).rejects.toThrow("The Library copy of pdf-tools changed outside Loadout.");
    // Nor does it spread to an AI tool that has no copy yet.
    await engine.setSkillActiveInTarget({
      skillName: "pdf-tools",
      targetId: "cursor",
      active: false,
    });
    await expect(
      engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "cursor",
        active: true,
      })
    ).rejects.toThrow("The Library copy of pdf-tools changed outside Loadout.");
    expect(await filesIn(claudeFolder())).toEqual({
      ...pdfToolsFiles,
      ...localChange,
    });
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });

  it("has nothing left to do once the edits are undone or the copy is deleted", async () => {
    await installCopies({ modifiedIn: ["claude-code"] });
    const engine = sandbox.launchEngine();
    const agreedVersion = await sandbox.modifiedVersionIn(
      "claude-code",
      "pdf-tools"
    );

    await removePath(join(claudeFolder(), "notes.md"));
    expect(
      await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion })
    ).toMatchObject({ kind: "changed" });
    // Keeping the edits stops managing a copy. This one has none.
    await engine.stopManagingTargetCopy(claudeCopy);
    expect(await copyState(engine, "claude-code")).toBe("synced");

    await removePath(claudeFolder());
    expect(
      await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion })
    ).toMatchObject({ kind: "changed" });
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });

  it("covers removing a Skill from the Library only where the user was told it would go", async () => {
    await installCopies();
    const engine = sandbox.launchEngine();
    await expect(
      engine.removeSkillFromLibrary("pdf-tools", ["cursor"])
    ).rejects.toThrow("would now delete its copy in Claude Code too");
    expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);

    await sandbox.seedTargetFolder("claude-code", "pdf-tools", localChange);
    expect(
      await engine.removeSkillFromLibrary("pdf-tools", ["cursor"])
    ).toMatchObject({ keptModifiedCopies: [{ id: "claude-code" }] });
  });
});

describe("turning one Skill on or off in several Targets", () => {
  const everywhere = {
    skillName: "pdf-tools",
    targetIds: ["claude-code", "cursor"] as SandboxTargetId[],
  };

  it("places every copy or none, and leaves alone what needs its own answer", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.seedTargetFolder("codex", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    const engine = sandbox.launchEngine();
    const cursorFolder = sandbox.skillFolderIn("cursor", "pdf-tools");
    const change = {
      ...everywhere,
      targetIds: [...everywhere.targetIds, "codex" as const],
    };
    const { rename: move } = await realFs();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to === cursorFolder) {
        throw new Error("Cursor is busy");
      }

      return move(from, to);
    });
    await expect(
      engine.setSkillActiveInTargets({ ...change, active: true })
    ).rejects.toThrow("Cursor is busy");
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    vi.mocked(rename).mockReset();

    expect(
      await engine.setSkillActiveInTargets({ ...change, active: true })
    ).toMatchObject({
      changed: ["claude-code", "cursor"],
      leftAlone: [{ kind: "unmanaged-skill", target: { id: "codex" } }],
    });
    expect(await filesIn(cursorFolder)).toEqual(pdfToolsFiles);

    await sandbox.seedTargetFolder("cursor", "pdf-tools", localChange);
    expect(
      await engine.setSkillActiveInTargets({ ...everywhere, active: false })
    ).toEqual({
      changed: ["claude-code"],
      leftAlone: [
        {
          kind: "modified-copy",
          skillName: "pdf-tools",
          target: { id: "cursor", name: "Cursor" },
        },
      ],
    });
    expect(await filesIn(cursorFolder)).toEqual({
      ...pdfToolsFiles,
      ...localChange,
    });
  });
});
