import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  // oxlint-disable-next-line no-restricted-imports -- Only read as the mock below.
  rename,
  stat,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messageOf } from "../shared/error-message";
import type { CoreEngine, SkillUpdateRequest } from "./api";
import {
  delayBranchResponse,
  useCoreSandbox,
  type SandboxTargetId,
} from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { gate } from "./testing/gate";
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
    open: vi.fn<typeof fs.open>(fs.open),
    writeFile: vi.fn<typeof fs.writeFile>(fs.writeFile),
    lstat: vi.fn<typeof fs.lstat>(fs.lstat),
  };
});
afterEach(() => {
  vi.mocked(rename).mockReset();
  vi.mocked(unlink).mockReset();
  vi.mocked(open).mockReset();
  vi.mocked(writeFile).mockReset();
  vi.mocked(lstat).mockReset();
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

const templates = { "templates/invoice.md": "mine" };
const lateSaves = [
  "a new file",
  "a new file in another folder",
  "a file saved by replacing it",
  "a file saved by a program that had it open",
] as const;

// Something saves to Claude Code's folder just as Loadout deletes one of its
// files, after the last check of all of it.
async function saveDuringDeletion(
  what: (typeof lateSaves)[number],
  file = "notes.md"
) {
  const { rename: move, unlink: remove } = await realFs();
  let doomed: unknown;
  vi.mocked(rename).mockImplementation(async (from, to) => {
    await move(from, to);
    const path = String(from);
    if (
      !path.startsWith(sandbox.skillsFolderOf("claude-code")) ||
      !path.endsWith(join(".loadout-displaced", file))
    )
      return;
    doomed = to;
    const folder = dirname(path);
    // Named so that most drives list it after SKILL.md.
    if (what === "a new file")
      await writeFile(join(folder, "update.md"), "saved late");
    if (what === "a new file in another folder") {
      await mkdir(join(folder, "templates"), { recursive: true });
      await writeFile(join(folder, "templates", "later.md"), "saved late");
    }
    if (what === "a file saved by replacing it")
      await writeFile(path, "saved late");
  });
  vi.mocked(unlink).mockImplementation(async (path) => {
    if (
      path === doomed &&
      what === "a file saved by a program that had it open"
    )
      await writeFile(path, "saved late");
    return remove(path);
  });
  return () => {
    vi.mocked(rename).mockReset();
    vi.mocked(unlink).mockReset();
  };
}

// The drive is full, so nothing can be written back.
async function saveOnAFullDrive(
  when: "before another try" | "at the last moment",
  unreadable = false
) {
  const {
    rename: move,
    unlink: remove,
    writeFile: write,
    open: openFile,
  } = await realFs();
  let doomed: unknown;
  vi.mocked(open).mockImplementation(async (path, ...rest) => {
    const file = await openFile(path, ...rest);
    if (unreadable) file.readFile = () => Promise.reject(new Error("EIO"));
    // Closing it fails too, which says nothing about the save.
    const close = file.close.bind(file);
    file.close = async () => {
      file.close = close;
      await close();
      if (path === doomed) throw new Error("EIO: close");
    };
    return file;
  });
  let tries = 0;
  vi.mocked(rename).mockImplementation(async (from, to) => {
    await move(from, to);
    if (String(from).endsWith(join(".loadout-displaced", "notes.md")))
      doomed = to;
  });
  vi.mocked(unlink).mockImplementation(async (path) => {
    if (path === doomed && !tries++) {
      await write(path, "saved late");
      if (when === "before another try")
        throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    }
    return remove(path);
  });
  vi.mocked(writeFile).mockImplementation((path, ...rest) =>
    path === doomed
      ? Promise.reject(new Error("ENOSPC: no space left on device"))
      : write(path, ...rest)
  );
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

  it.each(lateSaves)(
    "never deletes %s while it is being carried out, and can be given again",
    async (what) => {
      const { engine, notes } = await prepareLinkedFolders();
      for (const name of ["notes", "pdf-tools"])
        await sandbox.seedTargetFolder("claude-code", name, templates);
      const reference = { targetId: "claude-code", name: "notes" } as const;
      const asked = await engine.removeUnmanagedSkill(reference);
      if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
      const deleting = await sandbox.editsIn("claude-code", "pdf-tools");
      const stop = await saveDuringDeletion(what);
      const again = await engine.removeUnmanagedSkill({
        ...reference,
        agreedVersion: asked.version,
      });
      if (again.kind !== "unmanaged-skill") throw new Error("Deleted the save");
      const editsAgain = await engine.setSkillActiveInTarget({
        ...claudeCopy,
        active: false,
        deleting,
      });
      if (editsAgain.kind !== "modified-copy") throw new Error("Deleted it");
      stop();
      for (const folder of [notes, claudeFolder()])
        expect(Object.values(await filesIn(folder))).toContain("saved late");
      const skillsFolder = sandbox.skillsFolderOf("claude-code");
      expect((await readdir(skillsFolder)).toSorted()).toEqual([
        "notes",
        "pdf-tools",
      ]);

      await engine.removeUnmanagedSkill({
        ...reference,
        agreedVersion: again.version,
      });
      await engine.setSkillActiveInTarget({
        ...claudeCopy,
        active: false,
        deleting: editsAgain.version,
      });
      expect(await readdir(skillsFolder)).toEqual([]);
    }
  );

  it("says what is left if that isn't a Skill any more", async () => {
    const { engine, notes } = await prepareLinkedFolders();
    const reference = { targetId: "claude-code", name: "notes" } as const;
    const asked = await engine.removeUnmanagedSkill(reference);
    if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
    await saveDuringDeletion("a new file", "SKILL.md");
    await expect(
      engine.removeUnmanagedSkill({
        ...reference,
        agreedVersion: asked.version,
      })
    ).rejects.toThrow(`Something was saved in ${notes} as Loadout deleted it.`);
    expect(await filesIn(notes)).toEqual({ "update.md": "saved late" });
  });

  it.each([
    { what: "a link that leads elsewhere", name: "shared" },
    { what: "a folder that became a link", name: "templates" },
  ])("never deletes $what by the time it gets there", async ({ name }) => {
    const { engine } = await prepareLinkedFolders();
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", templates);
    const deleting = await sandbox.editsIn("claude-code", "pdf-tools");
    // The same files as the folder, but somewhere else.
    const elsewhere = join(sandbox.rootDir, "two");
    await writeFile(join(elsewhere, "invoice.md"), "mine");
    const { rename: move } = await realFs();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      const path = String(from);
      if (path.endsWith(join(".loadout-displaced", name))) {
        await removePath(path);
        await linkFolder(elsewhere, path);
      }
      return move(from, to);
    });
    expect(
      await engine.setSkillActiveInTarget({
        ...claudeCopy,
        active: false,
        deleting,
      })
    ).toMatchObject({ kind: "modified-copy" });
    expect(await realpath(join(claudeFolder(), name))).toBe(
      await realpath(elsewhere)
    );
    expect(await filesIn(elsewhere)).toEqual({ "invoice.md": "mine" });
  });

  it.each([
    { kept: true, what: "keeps the file", said: /^$/ },
    {
      kept: false,
      what: "says it may be lost",
      said: /^Something may have been saved to .*notes\.md just as Loadout deleted it\. If so, that save is lost/,
    },
  ])(
    "$what if it can't tell whether something was saved",
    async ({ kept, said }) => {
      const { engine } = await prepareLinkedFolders();
      const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
      const {
        rename: move,
        unlink: remove,
        writeFile: write,
        open: openFile,
      } = await realFs();
      let doomed: unknown;
      let isGone = false;
      vi.mocked(rename).mockImplementation(async (from, to) => {
        await move(from, to);
        if (String(from).endsWith(join(".loadout-displaced", "notes.md")))
          doomed = to;
      });
      vi.mocked(unlink).mockImplementation(async (path) => {
        if (path === doomed) {
          await write(path, "saved late");
          isGone = true;
        }
        return remove(path);
      });
      vi.mocked(open).mockImplementation(async (path, ...rest) => {
        const file = await openFile(path, ...rest);
        if (path !== doomed) return file;
        const read = file.createReadStream.bind(file);
        // Only the look after it is gone fails.
        file.createReadStream = (options) => {
          if (isGone) throw new Error("EIO: i/o error");
          return read(options);
        };
        return file;
      });
      vi.mocked(writeFile).mockImplementation((path, ...rest) =>
        path === doomed && !kept
          ? Promise.reject(new Error("ENOSPC: no space left on device"))
          : write(path, ...rest)
      );
      await engine.restoreTargetCopy({ ...claudeCopy, replacing });
      const { leftovers, warnings } = await engine.getLibraryOverview();
      const { folder } = leftovers![0]!;
      expect((await filesIn(folder))["notes.md"]).toBe(
        kept ? "saved late" : undefined
      );
      expect((warnings ?? []).join()).toMatch(said);
    }
  );

  it("mentions what is left even while it can't look at it", async () => {
    const { engine } = await prepareLinkedFolders();
    const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
    const stop = await saveDuringDeletion("a new file");
    await engine.restoreTargetCopy({ ...claudeCopy, replacing });
    stop();
    const { lstat: look } = await realFs();
    vi.mocked(lstat).mockImplementation(((path: string, options: object) =>
      path.endsWith(".loadout-displaced")
        ? Promise.reject(new Error("EIO: i/o error"))
        : look(path, options)) as typeof lstat);
    expect((await engine.getLibraryOverview()).leftovers).toHaveLength(1);
  });

  it("mentions a link it can't delete, wherever that leads", async () => {
    await installEditedCopies();
    const empty = join(sandbox.rootDir, "empty");
    await mkdir(empty);
    await removePath(claudeFolder());
    await linkFolder(empty, claudeFolder());
    const engine = sandbox.launchEngine();
    const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
    vi.mocked(unlink).mockRejectedValue(new Error("EIO: i/o error"));
    await engine.restoreTargetCopy({ ...claudeCopy, replacing });
    expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);
    expect((await engine.getLibraryOverview()).leftovers).toMatchObject([
      { skillName: "pdf-tools" },
    ]);
  });

  it("says both what it lost and where the rest is", async () => {
    const { engine, notes } = await prepareLinkedFolders();
    const reference = { targetId: "claude-code", name: "notes" } as const;
    const asked = await engine.removeUnmanagedSkill(reference);
    if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
    await saveOnAFullDrive("at the last moment");
    const { unlink: remove } = await realFs();
    const save = vi.mocked(unlink).getMockImplementation()!;
    vi.mocked(unlink).mockImplementation(async (path) => {
      await save(path).catch(() => remove(path));
      // Something new takes the folder's place meanwhile.
      await mkdir(notes, { recursive: true });
      await writeFile(join(notes, "new.md"), "new");
    });
    await expect(
      engine.removeUnmanagedSkill({
        ...reference,
        agreedVersion: asked.version,
      })
    ).rejects.toThrow(
      /That save is lost, .* Could not put back .* Original preserved at .*\.loadout-displaced\.$/
    );
    expect(await filesIn(notes)).toEqual({ "new.md": "new" });
  });

  it("never deletes a file saved while something else kept it locked", async () => {
    const { engine, notes } = await prepareLinkedFolders();
    const reference = { targetId: "claude-code", name: "notes" } as const;
    const asked = await engine.removeUnmanagedSkill(reference);
    if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
    await saveOnAFullDrive("before another try");
    expect(
      await engine.removeUnmanagedSkill({
        ...reference,
        agreedVersion: asked.version,
      })
    ).toMatchObject({ kind: "unmanaged-skill" });
    expect(await filesIn(notes)).toMatchObject({ "notes.md": "saved late" });
  });

  it.each(["read", "write"])(
    "says so if it could not %s back a save",
    async (what) => {
      const { engine, notes } = await prepareLinkedFolders();
      const reference = { targetId: "claude-code", name: "notes" } as const;
      const asked = await engine.removeUnmanagedSkill(reference);
      if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
      const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
      const [lostNotes, lostEdits] = [notes, claudeFolder()].map(
        (folder) =>
          `Something was saved to ${join(folder, "notes.md")} just as Loadout deleted it. That save is lost, because Loadout couldn't put it back (`
      );
      await saveOnAFullDrive("at the last moment", what === "read");
      await expect(
        engine.removeUnmanagedSkill({
          ...reference,
          agreedVersion: asked.version,
        })
      ).rejects.toThrow(lostNotes);
      await saveOnAFullDrive("at the last moment", what === "read");
      expect(
        await engine.restoreTargetCopy({ ...claudeCopy, replacing })
      ).toMatchObject({ kind: "changed" });
      expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);
      // The copy was replaced all the same.
      expect((await engine.getLibraryOverview()).warnings).toEqual([
        expect.stringContaining(lostEdits!),
      ]);
    }
  );

  it("says why if Loadout can't read a folder once it has moved it", async () => {
    const { engine, notes } = await prepareLinkedFolders();
    const reference = { targetId: "claude-code", name: "notes" } as const;
    const asked = await engine.removeUnmanagedSkill(reference);
    if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
    const { open: openFile } = await realFs();
    // Its working name is longer, which a deep path may have no room for.
    vi.mocked(open).mockImplementation((path, ...rest) =>
      String(path).includes(".loadout-displaced")
        ? Promise.reject(new Error("ENAMETOOLONG: name too long, open 'it'"))
        : openFile(path, ...rest)
    );
    await expect(
      engine.removeUnmanagedSkill({
        ...reference,
        agreedVersion: asked.version,
      })
    ).rejects.toThrow(
      `Some files in ${notes} can't be deleted (ENAMETOOLONG: name too long).`
    );
    expect(await filesIn(notes)).toEqual({
      "SKILL.md": "my notes Skill",
      ...edits,
    });
  });

  it("covers a Skill with a name as long as a drive allows", async () => {
    const { engine } = await prepareLinkedFolders();
    const name = "n".repeat(240);
    await sandbox.seedTargetFolder("claude-code", name, {
      "SKILL.md": "my notes Skill",
    });
    const reference = { targetId: "claude-code", name } as const;
    const asked = await engine.removeUnmanagedSkill(reference);
    if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
    const agreedVersion = asked.version;
    expect(
      await engine.removeUnmanagedSkill({ ...reference, agreedVersion })
    ).toEqual({ kind: "removed" });
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "pdf-tools"]);
  });

  it("leaves what can't be deleted under its own name, however often it is tried", async () => {
    const { engine, notes } = await prepareLinkedFolders();
    const reference = { targetId: "claude-code", name: "notes" } as const;
    for (let attempt = 0; attempt < 2; attempt++) {
      vi.mocked(unlink).mockRejectedValueOnce(new Error("EIO: i/o error"));
      const asked = await engine.removeUnmanagedSkill(reference);
      if (asked.kind !== "unmanaged-skill") throw new Error("Deleted unasked.");
      await expect(
        engine.removeUnmanagedSkill({
          ...reference,
          agreedVersion: asked.version,
        })
      ).rejects.toThrow(`Some files in ${notes} can't be deleted (EIO`);
    }
    expect(await filesIn(notes)).toEqual({
      "SKILL.md": "my notes Skill",
      ...edits,
    });
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "pdf-tools"]);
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
      ...edits,
    });
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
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

    it("is noticed whatever the file is called", async () => {
      const path = "__proto__";
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill(
        repository,
        { ...pdfToolsFiles, [path]: { content: "run", executable: true } },
        ["claude-code"]
      );
      await chmod(join(claudeFolder(), path), 0o644);
      const engine = sandbox.launchEngine();
      expect(await copyState(engine, "claude-code")).toBe("modified");
    });

    it("doesn't matter for the OS's own files", async () => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill(
        repository,
        {
          ...pdfToolsFiles,
          "desktop.ini": { content: "[.ShellClassInfo]", executable: true },
        },
        []
      );
      const engine = sandbox.launchEngine();
      await engine.setSkillActiveInTarget({ ...claudeCopy, active: true });
      expect(await copyState(engine, "claude-code")).toBe("synced");
    });

    it("is noticed in the Library too", async () => {
      const engine = await installScript();
      await sandbox.seedTargetFolder("claude-code", "pdf-tools", edits);
      const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
      await chmod(join(libraryFolder(), "SKILL.md"), 0o755);
      await expect(
        engine.restoreTargetCopy({ ...claudeCopy, replacing })
      ).rejects.toThrow("The Library copy of pdf-tools changed outside");
      expect(await filesIn(claudeFolder())).toMatchObject(edits);
    });

    it("is noticed in the files that are copied, even if it is undone by then", async () => {
      const engine = await installScript();
      await sandbox.seedTargetFolder("claude-code", "pdf-tools", edits);
      const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
      const inLibrary = join(libraryFolder(), "SKILL.md");
      await chmod(inLibrary, 0o755);
      const { open: openFile } = await realFs();
      vi.mocked(open).mockImplementation(async (path, ...rest) => {
        // Loadout has read what it will copy, and looks at the folder now.
        if (path === inLibrary) await chmod(inLibrary, 0o644);
        return openFile(path, ...rest);
      });
      await expect(
        engine.restoreTargetCopy({ ...claudeCopy, replacing })
      ).rejects.toThrow("The Library copy of pdf-tools changed outside");
      expect(await filesIn(claudeFolder())).toMatchObject(edits);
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

// Two folders here are one folder there.
describe.skipIf(process.platform === "linux")(
  "a Skill whose files this drive can't keep apart",
  () => {
    const files = {
      ...pdfToolsFiles,
      "Docs/one.md": "one",
      "docs/two.md": "two",
    };

    it("is refused whichever way they get in each other's way", async () => {
      sandbox.github.publish(repository, {
        files: { ...pdfToolsFiles, Docs: "a file", "docs/two.md": "two" },
      });
      const engine = sandbox.launchEngine();
      const { skills } = await engine.previewSource(repository);
      await expect(
        engine.installSkills([{ source: skills[0]!.source, targetIds: [] }])
      ).rejects.toThrow(
        "This drive can't keep every file in pdf-tools under its own name"
      );
    });

    it("is refused, because its copies would look edited at once", async () => {
      await sandbox.enableTargets("claude-code");
      await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
        "SKILL.md": "my own version",
      });
      sandbox.github.publish(repository, { files });
      const engine = sandbox.launchEngine();
      const { skills } = await engine.previewSource(repository);
      const version = await sandbox.versionOf("claude-code", "pdf-tools");
      await expect(
        engine.installSkills([
          {
            source: skills[0]!.source,
            targetIds: ["claude-code"],
            replacing: { "claude-code": version },
          },
        ])
      ).rejects.toThrow(
        "This drive can't keep every file in pdf-tools under its own name, such as docs/two.md."
      );
      expect(await engine.listLibrarySkills()).toEqual([]);
      expect(await filesIn(sandbox.skillsFolderOf("claude-code"))).toEqual({
        "pdf-tools/SKILL.md": "my own version",
      });
      expect(await readdir(join(sandbox.dataDir, "library"))).toEqual([]);
    });

    it.each(["manual", "automatic"])(
      "is explained as a version it can't use, and doesn't hold up the rest (%s)",
      async (mode) => {
        await sandbox.installSkill("acme/zines", namedSkillFiles("zines"), []);
        await installEditedCopies();
        const engine = sandbox.launchEngine();
        const { commitSha } = sandbox.github.publish(repository, { files });
        const zines = sandbox.github.publish("acme/zines", {
          files: { ...namedSkillFiles("zines"), "new.md": "new" },
        });
        await engine.setUpdateSettings({
          frequency: "daily",
          autoApplyUpdates: mode === "automatic",
        });
        await engine.checkForUpdatesIfDue();
        if (mode === "manual") {
          const update = { skillName: "pdf-tools", commitSha };
          await engine.updateSkills([update]).catch(() => {});
          await engine.updateSkills([
            { skillName: "zines", commitSha: zines.commitSha },
          ]);
        }
        expect(await engine.listLibrarySkills()).toMatchObject([
          {
            name: "pdf-tools",
            update: {
              kind: "unavailable",
              reason: expect.stringContaining("such as docs/two.md"),
            },
          },
          { name: "zines", source: { commitSha: zines.commitSha } },
        ]);
        expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);
      }
    );
  }
);

it("lets the rest catch up if a returning tool's drive can't keep one Skill", async () => {
  await sandbox.enableTargets("claude-code");
  await sandbox.installSkill(repository, pdfToolsFiles, ["claude-code"]);
  await sandbox.installSkill("acme/slides", namedSkillFiles("slides"), [
    "claude-code",
  ]);
  const away = await sandbox.hideAiTool("claude-code");
  const revised = { ...namedSkillFiles("slides"), "new.md": "new" };
  const slides = sandbox.github.publish("acme/slides", { files: revised });
  const engine = sandbox.launchEngine();
  const update = await findRevision(engine);
  await engine.updateSkills([
    update,
    { skillName: "slides", commitSha: slides.commitSha },
  ]);
  await away.restore();
  const { writeFile: write } = await realFs();
  vi.mocked(writeFile).mockImplementation(async (path, ...rest) => {
    if (String(path).includes(".pdf-tools."))
      throw Object.assign(new Error("EINVAL"), { code: "EINVAL" });
    return write(path, ...rest);
  });

  // Twice, because it stays that way until something changes.
  for (let look = 0; look < 2; look++) {
    expect((await engine.getLibraryOverview()).outdated).toMatchObject([
      {
        skillNames: ["pdf-tools"],
        reason: expect.stringContaining("This drive can't keep every file"),
      },
    ]);
    expect(await copyState(engine, "claude-code")).toBe("synced");
    expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "slides"))
    ).toEqual(revised);
  }
  vi.mocked(writeFile).mockReset();
  expect(await copyState(engine, "claude-code")).toBe("synced");
  expect(await filesIn(claudeFolder())).toEqual(revisedPdfToolsFiles);
});

it("doesn't hold a version that failed against a newer one found meanwhile", async () => {
  // It is looked up last, so by then the check has its answer about pdf-tools.
  await sandbox.installSkill("acme/zines", namedSkillFiles("zines"), []);
  await installEditedCopies();
  let now = Date.now();
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: false,
  });
  const update = await findRevision(engine);
  const placing = { reached: gate(), answer: gate() };
  const { writeFile: write } = await realFs();
  vi.mocked(writeFile).mockImplementation(async (path, ...rest) => {
    if (!String(path).includes(".pdf-tools.")) return write(path, ...rest);
    placing.reached.release();
    await placing.answer.waiting;
    throw Object.assign(new Error("EINVAL"), { code: "EINVAL" });
  });
  const updating = engine.updateSkills([update]).catch(messageOf);
  await placing.reached.waiting;
  const newer = sandbox.github.publish(repository, {
    files: { ...revisedPdfToolsFiles, "new.md": "new" },
  });
  now += 25 * 3_600_000;
  const requests = sandbox.github.branchRequests.length;
  const checking = engine.checkForUpdatesIfDue();
  await vi.waitFor(() =>
    expect(sandbox.github.branchRequests).toHaveLength(requests + 2)
  );
  placing.answer.release();
  expect(await updating).toContain("This drive can't keep every file in");
  await checking;
  expect((await engine.listLibrarySkills())[0]?.update).toMatchObject({
    kind: "available",
    commitSha: newer.commitSha,
  });
});

it("puts the Library's own copy back even if it can't delete the new one", async () => {
  await installEditedCopies();
  const engine = sandbox.launchEngine();
  const update = await findRevision(engine);
  const { rename: move } = await realFs();
  let saving = false;
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === join(sandbox.dataDir, "library.json")) {
      saving = true;
      throw new Error("ENOSPC: no space left on device");
    }
    if (saving && dirname(String(from)).endsWith(".loadout-staging"))
      throw new Error("EIO: i/o error");
    return move(from, to);
  });
  await expect(engine.updateSkills([update])).rejects.toThrow(
    /^ENOSPC.*Recovery incomplete for .*\(EIO: i\/o error The new copy is still at .*\.loadout-staging\.\)$/
  );
  vi.mocked(rename).mockReset();
  expect(await filesIn(libraryFolder())).toEqual(pdfToolsFiles);
  expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);
  await engine.updateSkills([update]);
  expect(await filesIn(claudeFolder())).toEqual(revisedPdfToolsFiles);
});

it.each(["can't be read", "was edited"])(
  "puts the Library's own copy back even if the new one %s by then",
  async (problem) => {
    await installEditedCopies();
    const engine = sandbox.launchEngine();
    const update = await findRevision(engine);
    const { rename: move, open: openFile, writeFile: write } = await realFs();
    let saving = false;
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to !== join(sandbox.dataDir, "library.json")) return move(from, to);
      saving = true;
      if (problem === "was edited")
        await write(join(libraryFolder(), "by-hand.md"), "mine");
      throw new Error("ENOSPC: no space left on device");
    });
    vi.mocked(open).mockImplementation((path, ...rest) =>
      saving &&
      problem === "can't be read" &&
      String(path).includes(".loadout-staging")
        ? Promise.reject(new Error("EBUSY: resource busy or locked, open 'it'"))
        : openFile(path, ...rest)
    );
    await expect(engine.updateSkills([update])).rejects.toThrow(
      /^ENOSPC.*Recovery incomplete for .*The new copy is still at .*\.loadout-staging\.\)$/
    );
    vi.mocked(rename).mockReset();
    vi.mocked(open).mockReset();
    // It matches its record, so everything goes on working.
    for (const folder of [libraryFolder(), claudeFolder()])
      expect(await filesIn(folder)).toEqual(pdfToolsFiles);
    await engine.updateSkills([update]);
    expect(await filesIn(libraryFolder())).toEqual(revisedPdfToolsFiles);
  }
);

it("can add a Skill again after a failure, even if its files changed meanwhile", async () => {
  sandbox.github.publish(repository, { files: pdfToolsFiles });
  const engine = sandbox.launchEngine();
  const { skills } = await engine.previewSource(repository);
  const request = { source: skills[0]!.source, targetIds: [] };
  const { rename: move } = await realFs();
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to !== join(sandbox.dataDir, "library.json")) return move(from, to);
    await writeFile(join(libraryFolder(), "stray.md"), "stray");
    throw new Error("ENOSPC: no space left on device");
  });
  await expect(engine.installSkills([request])).rejects.toThrow(
    /^ENOSPC.*The new copy is still at .*\.loadout-staging\.\)$/
  );
  vi.mocked(rename).mockReset();
  await engine.installSkills([request]);
  expect(await filesIn(libraryFolder())).toEqual(pdfToolsFiles);
});

it("says what happened to files during automatic updates", async () => {
  await installEditedCopies();
  const engine = sandbox.launchEngine();
  sandbox.github.publish(repository, { files: revisedPdfToolsFiles });
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  const { rename: move } = await realFs();
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === join(sandbox.dataDir, "library.json"))
      throw new Error("ENOSPC: no space left on device");
    if (to === claudeFolder() && String(from).endsWith(".loadout-displaced"))
      throw new Error("EIO: i/o error");
    return move(from, to);
  });
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow("ENOSPC");
  vi.mocked(rename).mockReset();
  expect((await engine.getLibraryOverview()).warnings).toEqual([
    expect.stringMatching(/Original preserved at .*\.loadout-displaced\.$/),
  ]);
});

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

  it.each(lateSaves)(
    "keeps %s as the old copy is being deleted, and says where",
    async (what) => {
      await installEditedCopies("claude-code");
      await sandbox.seedTargetFolder("claude-code", "pdf-tools", templates);
      const engine = sandbox.launchEngine();
      const update = await findRevision(engine);
      const version = await sandbox.editsIn("claude-code", "pdf-tools");
      const stop = await saveDuringDeletion(what);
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
      ).toEqual({ kind: "updated", keptModifiedCopies: [] });
      stop();

      expect(await filesIn(claudeFolder())).toEqual(revisedPdfToolsFiles);
      expect(await copyState(sandbox.launchEngine(), "claude-code")).toBe(
        "synced"
      );
      const { leftovers = [] } = await engine.getLibraryOverview();
      const { folder } = leftovers[0]!;
      expect(leftovers).toEqual([
        {
          skillName: "pdf-tools",
          target: { id: "claude-code", name: "Claude Code" },
          folder,
        },
      ]);
      expect(Object.values(await filesIn(folder))).toContain("saved late");
      await removePath(folder);
      expect(await engine.getLibraryOverview()).not.toHaveProperty("leftovers");
    }
  );

  // Windows doesn't move a folder while one of its files is open.
  it.skipIf(process.platform === "win32")(
    "leaves a file to the program that saves to it while Loadout reads it",
    async () => {
      await installEditedCopies("claude-code");
      const engine = sandbox.launchEngine();
      const update = await findRevision(engine);
      const version = await sandbox.editsIn("claude-code", "pdf-tools");
      const { rename: move, open: openFile } = await realFs();
      const program = await openFile(join(claudeFolder(), "notes.md"), "a");
      const modified = 1_700_000_000;
      await program.utimes(modified, modified);
      let doomed: unknown;
      vi.mocked(rename).mockImplementation(async (from, to) => {
        await move(from, to);
        if (String(from).endsWith(join(".loadout-displaced", "notes.md")))
          doomed = to;
      });
      vi.mocked(open).mockImplementation(async (path, ...rest) => {
        const file = await openFile(path, ...rest);
        if (path !== doomed) return file;
        const lookUp = file.stat.bind(file) as typeof file.stat;
        let looks = 0;
        // The second look is right after reading it.
        file.stat = (async (options: { bigint: false }) => {
          if (++looks === 2) {
            await program.write(", saved while reading");
            // Some programs keep the time a file had.
            await program.utimes(modified, modified);
          }
          return lookUp(options);
        }) as typeof file.stat;
        return file;
      });
      await engine.updateSkills([
        {
          ...update,
          edits: {
            answer: "replace",
            copies: [{ targetId: "claude-code", version }],
          },
        },
      ]);
      await program.write(", and after");
      await program.close();
      const { leftovers } = await engine.getLibraryOverview();
      expect(
        await readFile(join(leftovers![0]!.folder, "notes.md"), "utf8")
      ).toBe("mine, saved while reading, and after");
    }
  );

  it("keeps both files if one is saved where the other was just moved from", async () => {
    await installEditedCopies();
    await removePath(claudeFolder());
    await writeFile(claudeFolder(), "all in one file");
    const engine = sandbox.launchEngine();
    const replacing = await sandbox.editsIn("claude-code", "pdf-tools");
    const { rename: move } = await realFs();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      await move(from, to);
      if (from === claudeFolder())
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
