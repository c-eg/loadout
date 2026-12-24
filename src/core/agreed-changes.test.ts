import {
  chmod,
  mkdir,
  readdir,
  readFile,
  // oxlint-disable-next-line no-restricted-imports -- Only read as the mock below.
  rename,
  stat,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreEngine, SkillUpdateRequest } from "./api";
import {
  delayBranchResponse,
  useCoreSandbox,
  type SandboxTargetId,
} from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "./testing/skill-fixtures";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    rename: vi.fn<typeof fs.rename>(fs.rename),
    unlink: vi.fn<typeof fs.unlink>(fs.unlink),
  };
});
afterEach(() => {
  vi.mocked(rename).mockReset();
  vi.mocked(unlink).mockReset();
});

const sandbox = useCoreSandbox();
const repository = "acme/pdf-tools";
const claudeCopy = { skillName: "pdf-tools", targetId: "claude-code" } as const;
const claudeFolder = () => sandbox.skillFolderIn("claude-code", "pdf-tools");
const libraryFolder = () => join(sandbox.dataDir, "library", "pdf-tools");
const edits = { "notes.md": "mine" };

function realFs() {
  return vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
}

async function installEditedCopies(...edited: SandboxTargetId[]) {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.installSkill(repository, pdfToolsFiles, [
    "claude-code",
    "cursor",
  ]);
  for (const targetId of edited)
    await sandbox.seedTargetFolder(targetId, "pdf-tools", edits);
}

async function findRevision(engine: CoreEngine) {
  const { commitSha } = sandbox.github.publish(repository, {
    files: revisedPdfToolsFiles,
  });
  await engine.checkForUpdates();
  return { skillName: "pdf-tools", commitSha } satisfies SkillUpdateRequest;
}

async function copyState(engine: CoreEngine, targetId: SandboxTargetId) {
  const [skill] = await engine.listLibrarySkills();
  return skill?.activeTargets.find(({ id }) => id === targetId)?.copy;
}

// An edited copy and a Skill of the user's own, each with a link inside.
async function prepareLinkedFolders() {
  await installEditedCopies("claude-code");
  for (const name of ["one", "two"])
    await mkdir(join(sandbox.rootDir, name), { recursive: true });
  const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
    "SKILL.md": "my notes Skill",
    ...edits,
  });
  for (const folder of [claudeFolder(), notes])
    await linkFolder(join(sandbox.rootDir, "one"), join(folder, "shared"));
  return { engine: sandbox.launchEngine(), notes };
}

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
      const seen = await sandbox.editsIn("claude-code", "pdf-tools");
      const reference = { targetId: "claude-code", name: "notes" } as const;
      const asked = await engine.removeUnmanagedSkill(reference);
      if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
      await change(claudeFolder());
      await change(notes);
      const before = await filesIn(sandbox.skillsFolderOf("claude-code"));
      const version = await sandbox.editsIn("claude-code", "pdf-tools");
      expect(version).not.toBe(seen);

      const askAgain = { kind: "modified-copy", version };
      expect(
        await engine.restoreTargetCopy({ ...claudeCopy, replacing: seen })
      ).toEqual(askAgain);
      expect(
        await engine.setSkillActiveInTarget({
          ...claudeCopy,
          active: false,
          deleting: seen,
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
    await installEditedCopies("claude-code");
    const engine = sandbox.launchEngine();
    const deleting = await sandbox.editsIn("claude-code", "pdf-tools");
    const { rename: move } = await realFs();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === claudeFolder())
        await writeFile(join(claudeFolder(), "later.md"), "later");
      return move(from, to);
    });

    expect(
      await engine.setSkillActiveInTarget({
        ...claudeCopy,
        active: false,
        deleting,
      })
    ).toMatchObject({ kind: "modified-copy" });
    expect(await filesIn(claudeFolder())).toEqual({
      ...pdfToolsFiles,
      ...edits,
      "later.md": "later",
    });
  });

  it("doesn't cover a newer version arriving in the Library", async () => {
    await installEditedCopies("claude-code");
    await sandbox.installAiTool("codex");
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("codex", true);
    await sandbox.seedTargetFolder("codex", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
    const own = await sandbox.versionOf("codex", "pdf-tools");
    sandbox.github.publish(repository, { files: revisedPdfToolsFiles });
    await engine.setUpdateSettings({
      frequency: "daily",
      autoApplyUpdates: true,
    });
    expect(await engine.checkForUpdatesIfDue()).toMatchObject({ applied: 1 });

    expect(
      await engine.restoreTargetCopy({ ...claudeCopy, replacing })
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
    await installEditedCopies("claude-code");
    const engine = sandbox.launchEngine();
    const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
    await writeFile(join(libraryFolder(), "by-hand.md"), "surprise");
    await expect(
      engine.restoreTargetCopy({ ...claudeCopy, replacing })
    ).rejects.toThrow("The Library copy of pdf-tools changed outside Loadout.");
    expect(await filesIn(claudeFolder())).toEqual({
      ...pdfToolsFiles,
      ...edits,
    });
  });

  it("has nothing left to do once the edits are undone or the copy is deleted", async () => {
    await installEditedCopies("claude-code");
    const engine = sandbox.launchEngine();
    const replacing = await sandbox.editsIn("claude-code", "pdf-tools");

    await removePath(join(claudeFolder(), "notes.md"));
    expect(
      await engine.restoreTargetCopy({ ...claudeCopy, replacing })
    ).toMatchObject({ kind: "changed" });
    // Keeping the edits stops managing a copy. This one has none.
    await engine.stopManagingTargetCopy(claudeCopy);
    expect(await copyState(engine, "claude-code")).toBe("synced");

    await removePath(claudeFolder());
    expect(
      await engine.restoreTargetCopy({ ...claudeCopy, replacing })
    ).toMatchObject({ kind: "changed" });
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });

  it("covers removing a Skill from the Library only where the user was told it would go", async () => {
    await installEditedCopies();
    const engine = sandbox.launchEngine();
    await expect(
      engine.removeSkillFromLibrary("pdf-tools", ["cursor"])
    ).rejects.toThrow("would now delete its copy in Claude Code too");
    expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);

    await sandbox.seedTargetFolder("claude-code", "pdf-tools", edits);
    expect(
      await engine.removeSkillFromLibrary("pdf-tools", ["cursor"])
    ).toMatchObject({ keptModifiedCopies: [{ id: "claude-code" }] });
  });
});

const script = () => join(claudeFolder(), "scripts", "fill.sh");
const withScript = {
  ...pdfToolsFiles,
  "scripts/fill.sh": { content: "echo fill", executable: true },
};

async function installScript() {
  await sandbox.enableTargets("claude-code");
  await sandbox.installSkill(repository, withScript, ["claude-code"]);
  return sandbox.launchEngine();
}

// Windows has no such permission.
describe.skipIf(process.platform === "win32")(
  "changing whether a script can run",
  () => {
    it("counts as an edit, which an update leaves alone and only an answer undoes", async () => {
      const engine = await installScript();
      expect(await copyState(engine, "claude-code")).toBe("synced");
      // Only the user can't run it any more.
      await chmod(script(), 0o655);
      expect(await copyState(engine, "claude-code")).toBe("modified");
      await chmod(script(), 0o644);
      expect(await copyState(engine, "claude-code")).toBe("modified");

      sandbox.github.publish(repository, {
        files: { ...withScript, "new.md": "new" },
      });
      await engine.setUpdateSettings({
        frequency: "daily",
        autoApplyUpdates: true,
      });
      expect(await engine.checkForUpdatesIfDue()).toMatchObject({ applied: 1 });
      expect((await stat(script())).mode & 0o111).toBe(0);

      const seen = await sandbox.editsIn("claude-code", "pdf-tools");
      await chmod(join(claudeFolder(), "SKILL.md"), 0o755);
      expect(
        await engine.restoreTargetCopy({ ...claudeCopy, replacing: seen })
      ).toMatchObject({ kind: "modified-copy" });
      await engine.restoreTargetCopy({
        ...claudeCopy,
        replacing: await sandbox.editsIn("claude-code", "pdf-tools"),
      });
      expect((await stat(script())).mode & 0o100).toBe(0o100);
      expect(await copyState(engine, "claude-code")).toBe("synced");
    });

    it("is noticed in every tool that came back at the same time", async () => {
      await sandbox.enableTargets("claude-code", "cursor");
      await sandbox.installSkill(repository, withScript, [
        "claude-code",
        "cursor",
      ]);
      const engine = sandbox.launchEngine();
      const away = [
        await sandbox.hideAiTool("claude-code"),
        await sandbox.hideAiTool("cursor"),
      ];
      const { commitSha } = sandbox.github.publish(repository, {
        files: { ...withScript, "new.md": "new" },
      });
      await engine.checkForUpdates();
      await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
      for (const tool of away) await tool.restore();
      expect(await copyState(engine, "claude-code")).toBe("synced");
      await chmod(script(), 0o644);
      expect(await copyState(engine, "claude-code")).toBe("modified");
    });

    it("can be all that an update changes", async () => {
      const engine = await installScript();
      await sandbox.installAiTool("codex");
      await engine.setTargetEnabled("codex", true);
      await sandbox.seedTargetFolder("codex", "pdf-tools", {
        "SKILL.md": "my own version",
      });
      const own = await sandbox.versionOf("codex", "pdf-tools");
      const away = await sandbox.hideAiTool("claude-code");
      const { commitSha } = sandbox.github.publish(repository, {
        files: { ...withScript, "scripts/fill.sh": "echo fill" },
      });
      await engine.checkForUpdates();
      await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);

      // The user agreed to get the version before it.
      expect(
        await engine.turnOnSkills({
          targetId: "codex",
          skillNames: ["pdf-tools"],
          replacing: [{ skillName: "pdf-tools", version: own }],
        })
      ).toMatchObject({ turnedOn: [] });
      await away.restore();
      expect(await copyState(engine, "claude-code")).toBe("synced");
      expect((await stat(script())).mode & 0o111).toBe(0);
    });

    it("isn't held against a copy placed before Loadout kept track of it", async () => {
      const engine = await installScript();
      const manifest = join(sandbox.dataDir, "library.json");
      const saved = JSON.parse(await readFile(manifest, "utf8"));
      delete saved.skills["pdf-tools"].targets["claude-code"].executeBits;
      await writeFile(manifest, JSON.stringify(saved));
      await chmod(script(), 0o644);
      expect(await copyState(engine, "claude-code")).toBe("synced");
    });
  }
);

describe("updating a Skill with Modified copies", () => {
  it("replaces or keeps the edits the user decided about, in one go", async () => {
    await installEditedCopies("claude-code");
    const engine = sandbox.launchEngine();
    const update = await findRevision(engine);
    const version = await sandbox.editsIn("claude-code", "pdf-tools");
    const copies = [{ targetId: "claude-code" as const, version }];

    expect(
      await engine.updateSkills([
        { ...update, edits: { answer: "replace", copies } },
      ])
    ).toMatchObject({ kind: "updated" });
    for (const targetId of ["claude-code", "cursor"] as const) {
      expect(await copyState(engine, targetId)).toBe("synced");
      expect(
        await filesIn(sandbox.skillFolderIn(targetId, "pdf-tools"))
      ).toEqual(revisedPdfToolsFiles);
    }

    await sandbox.seedTargetFolder("claude-code", "pdf-tools", edits);
    const again = sandbox.github.publish(repository, { files: pdfToolsFiles });
    const later = sandbox.launchEngine(undefined, () => Date.now() + 120_000);
    await later.checkForUpdates();
    expect(
      await later.updateSkills([
        {
          skillName: "pdf-tools",
          commitSha: again.commitSha,
          edits: { answer: "keep", copies: [{ targetId: "claude-code" }] },
        },
      ])
    ).toEqual({
      kind: "updated",
      keptModifiedCopies: [{ id: "claude-code", name: "Claude Code" }],
      leftModified: [],
    });
    expect(await copyState(later, "claude-code")).toBeUndefined();
    expect(await filesIn(claudeFolder())).toEqual({
      ...revisedPdfToolsFiles,
      ...edits,
    });
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });

  it("updates nothing, and downloads nothing, until the user has decided about edits as they are now", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/slides", namedSkillFiles("slides"), []);
    await installEditedCopies("claude-code");
    const engine = sandbox.launchEngine();
    const slides = sandbox.github.publish("acme/slides", {
      files: { ...namedSkillFiles("slides"), "new.md": "new" },
    });
    const update = await findRevision(engine);
    const version = await sandbox.editsIn("claude-code", "pdf-tools");
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "later.md": "later",
    });
    const requests = sandbox.github.branchRequests.length;

    expect(
      await engine.updateSkills([
        { skillName: "slides", commitSha: slides.commitSha },
        {
          ...update,
          edits: {
            answer: "replace",
            copies: [{ targetId: "claude-code", version }],
          },
        },
      ])
    ).toEqual({ kind: "undecided" });

    expect(sandbox.github.branchRequests).toHaveLength(requests);
    expect(await filesIn(claudeFolder())).toEqual({
      ...pdfToolsFiles,
      ...edits,
      "later.md": "later",
    });
    expect(await filesIn(libraryFolder())).toEqual(pdfToolsFiles);
    expect(await engine.listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", update: { kind: "available" } },
      { name: "slides", update: { kind: "available" } },
    ]);
  });

  it("puts back a copy that something is still saving to as it is deleted", async () => {
    await installEditedCopies("claude-code");
    const engine = sandbox.launchEngine();
    const update = await findRevision(engine);
    const version = await sandbox.editsIn("claude-code", "pdf-tools");
    const { rename: move } = await realFs();
    let displaced = "";
    vi.mocked(rename).mockImplementation(async (from, to) => {
      await move(from, to);
      if (from === claudeFolder()) displaced ||= String(to);
      // Everything has been checked and recorded by now.
      if (to === join(sandbox.dataDir, "library.json"))
        await writeFile(join(displaced, "later.md"), "later").catch(() => {});
    });

    expect(
      await engine.updateSkills([
        {
          ...update,
          edits: {
            answer: "replace",
            copies: [{ targetId: "claude-code", version }],
          },
        },
      ])
    ).toEqual({
      kind: "updated",
      keptModifiedCopies: [],
      leftModified: [{ id: "claude-code", name: "Claude Code" }],
    });
    vi.mocked(rename).mockReset();

    expect(await filesIn(claudeFolder())).toEqual({
      ...pdfToolsFiles,
      ...edits,
      "later.md": "later",
    });
    expect(await copyState(sandbox.launchEngine(), "claude-code")).toBe(
      "modified"
    );
    expect(await copyState(engine, "cursor")).toBe("synced");
    expect(await filesIn(libraryFolder())).toEqual(revisedPdfToolsFiles);
    // Undoing the edits brings it up to date, like any other copy.
    for (const name of ["notes.md", "later.md"])
      await removePath(join(claudeFolder(), name));
    expect(await copyState(engine, "claude-code")).toBe("synced");
    expect(await filesIn(claudeFolder())).toEqual(revisedPdfToolsFiles);
  });

  it("keeps both files if one is saved where it was putting the other back", async () => {
    await installEditedCopies();
    await removePath(claudeFolder());
    await writeFile(claudeFolder(), "all in one file");
    const engine = sandbox.launchEngine();
    const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
    const { unlink: remove } = await realFs();
    vi.mocked(unlink).mockImplementation(async (path) => {
      await remove(path);
      if (path === claudeFolder())
        await writeFile(claudeFolder(), "saved just now", { flag: "wx" });
    });

    const result = engine.restoreTargetCopy({ ...claudeCopy, replacing });
    await expect(result).rejects.toThrow(/Original preserved at/);

    expect(await readFile(claudeFolder(), "utf8")).toBe("saved just now");
    const preserved = (
      await readdir(sandbox.skillsFolderOf("claude-code"))
    ).find((name) => name.endsWith(".loadout-displaced"));
    expect(
      await readFile(
        join(sandbox.skillsFolderOf("claude-code"), preserved!),
        "utf8"
      )
    ).toBe("all in one file");
  });

  it.each(["deletes", "edits"])(
    "goes by the copy as it is after the download, if the user %s it meanwhile",
    async (what) => {
      await installEditedCopies("claude-code");
      const update = await findRevision(sandbox.launchEngine());
      const version = await sandbox.editsIn("claude-code", "pdf-tools");
      const download = delayBranchResponse(sandbox);
      const engine = sandbox.launchEngine();
      const updating = engine.updateSkills([
        {
          ...update,
          edits: {
            answer: "replace",
            copies: [{ targetId: "claude-code", version }],
          },
        },
      ]);
      await download.started;
      if (what === "deletes") await removePath(claudeFolder());
      else await writeFile(join(claudeFolder(), "later.md"), "later");
      download.release();

      const deleted = what === "deletes";
      expect(await updating).toMatchObject({
        kind: deleted ? "updated" : "undecided",
      });
      expect(await copyState(engine, "claude-code")).toBe(
        deleted ? "missing" : "modified"
      );
      expect(await filesIn(sandbox.skillsFolderOf("claude-code"))).toEqual(
        deleted
          ? {}
          : Object.fromEntries(
              Object.entries({
                ...pdfToolsFiles,
                ...edits,
                "later.md": "later",
              }).map(([path, content]) => [`pdf-tools/${path}`, content])
            )
      );
      expect(await filesIn(libraryFolder())).toEqual(
        deleted ? revisedPdfToolsFiles : pdfToolsFiles
      );
    }
  );

  it.each(["a later copy can't be replaced", "a file is saved after the move"])(
    "puts everything back if %s",
    async (problem) => {
      await installEditedCopies("claude-code", "cursor");
      const engine = sandbox.launchEngine();
      const update = await findRevision(engine);
      const cursorFolder = sandbox.skillFolderIn("cursor", "pdf-tools");
      const manifest = join(sandbox.dataDir, "library.json");
      const before = await readFile(manifest, "utf8");
      const copies = await Promise.all(
        (["claude-code", "cursor"] as const).map(async (targetId) => ({
          targetId,
          version: await sandbox.editsIn(targetId, "pdf-tools"),
        }))
      );
      const { rename: move } = await realFs();
      let displaced = "";
      vi.mocked(rename).mockImplementation(async (from, to) => {
        if (from === claudeFolder()) displaced ||= String(to);
        if (from === cursorFolder) {
          if (problem === "a later copy can't be replaced")
            throw new Error("Cursor is busy");
          await writeFile(join(displaced, "later.md"), "later");
        }
        return move(from, to);
      });

      await expect(
        engine.updateSkills([
          { ...update, edits: { answer: "replace", copies } },
        ])
      ).rejects.toThrow(
        problem === "a later copy can't be replaced"
          ? "Cursor is busy"
          : "changed after you chose to replace it"
      );

      expect(await filesIn(claudeFolder())).toEqual({
        ...pdfToolsFiles,
        ...edits,
        ...(problem === "a later copy can't be replaced"
          ? {}
          : { "later.md": "later" }),
      });
      expect(await filesIn(cursorFolder)).toEqual({
        ...pdfToolsFiles,
        ...edits,
      });
      expect(await filesIn(libraryFolder())).toEqual(pdfToolsFiles);
      expect(await readFile(manifest, "utf8")).toBe(before);
      expect((await engine.listLibrarySkills())[0]?.update).toMatchObject({
        kind: "available",
      });
    }
  );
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
      if (to === cursorFolder) throw new Error("Cursor is busy");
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

    await sandbox.seedTargetFolder("cursor", "pdf-tools", edits);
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
    expect(await filesIn(cursorFolder)).toEqual({ ...pdfToolsFiles, ...edits });
  });
});
