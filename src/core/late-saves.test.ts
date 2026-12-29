import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  // oxlint-disable-next-line no-restricted-imports -- Only read as the mock below.
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { resetFsMocks } from "./testing/fs-mocks";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { pdfToolsFiles } from "./testing/skill-fixtures";
import {
  modifiedCopies,
  claudeCopy,
  localChange,
  realFs,
  templates,
  lateSaves,
} from "./testing/modified-copies";

vi.mock("node:fs/promises", async (importOriginal) => {
  const { mockFs } = await import("./testing/fs-mocks");

  return mockFs(await importOriginal());
});

afterEach(resetFsMocks);

const sandbox = useCoreSandbox();
const {
  claudeFolder,
  installCopies,
  prepareLinkedFolders,
  saveDuringDeletion,
} = modifiedCopies(sandbox);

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

    if (unreadable) {
      file.readFile = () => Promise.reject(new Error("EIO"));
    }

    // Closing it fails too, which says nothing about the save.
    const close = file.close.bind(file);
    file.close = async () => {
      file.close = close;
      await close();

      if (path === doomed) {
        throw new Error("EIO: close");
      }
    };

    return file;
  });
  let tries = 0;
  vi.mocked(rename).mockImplementation(async (from, to) => {
    await move(from, to);

    if (String(from).endsWith(join(".loadout-displaced", "notes.md"))) {
      doomed = to;
    }
  });
  vi.mocked(unlink).mockImplementation(async (path) => {
    if (path === doomed && !tries++) {
      await write(path, "saved late");

      if (when === "before another try") {
        throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      }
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
  it.each(lateSaves)(
    "never deletes %s while it is being carried out, and can be given again",
    async (what) => {
      const { engine, notes } = await prepareLinkedFolders();

      for (const name of ["notes", "pdf-tools"]) {
        await sandbox.seedTargetFolder("claude-code", name, templates);
      }

      const reference = { targetId: "claude-code", name: "notes" } as const;
      const asked = await engine.removeUnmanagedSkill(reference);

      if (asked.kind !== "unmanaged-skill") {
        throw new Error("Deleted unasked.");
      }

      const agreedVersion = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
      const stop = await saveDuringDeletion(what);
      const again = await engine.removeUnmanagedSkill({
        ...reference,
        agreedVersion: asked.version,
      });

      if (again.kind !== "unmanaged-skill") {
        throw new Error("Deleted the save");
      }

      const modifiedAgain = await engine.setSkillActiveInTarget({
        ...claudeCopy,
        active: false,
        agreedVersion,
      });

      if (modifiedAgain.kind !== "modified-copy") {
        throw new Error("Deleted it");
      }

      stop();

      for (const folder of [notes, claudeFolder()]) {
        expect(Object.values(await filesIn(folder))).toContain("saved late");
      }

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
        agreedVersion: modifiedAgain.version,
      });
      expect(await readdir(skillsFolder)).toEqual([]);
    }
  );

  it("says what is left if that isn't a Skill any more", async () => {
    const { engine, notes } = await prepareLinkedFolders();
    const reference = { targetId: "claude-code", name: "notes" } as const;
    const asked = await engine.removeUnmanagedSkill(reference);

    if (asked.kind !== "unmanaged-skill") {
      throw new Error("Deleted unasked.");
    }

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
    const agreedVersion = await sandbox.modifiedVersionIn(
      "claude-code",
      "pdf-tools"
    );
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
        agreedVersion,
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
      const agreedVersion = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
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

        if (String(from).endsWith(join(".loadout-displaced", "notes.md"))) {
          doomed = to;
        }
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

        if (path !== doomed) {
          return file;
        }

        const read = file.createReadStream.bind(file);
        // Only the look after it is gone fails.
        file.createReadStream = (options) => {
          if (isGone) {
            throw new Error("EIO: i/o error");
          }

          return read(options);
        };

        return file;
      });
      vi.mocked(writeFile).mockImplementation((path, ...rest) =>
        path === doomed && !kept
          ? Promise.reject(new Error("ENOSPC: no space left on device"))
          : write(path, ...rest)
      );
      await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion });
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
    const agreedVersion = await sandbox.modifiedVersionIn(
      "claude-code",
      "pdf-tools"
    );
    const stop = await saveDuringDeletion("a new file");
    await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion });
    stop();
    const { lstat: look } = await realFs();
    vi.mocked(lstat).mockImplementation(((path: string, options: object) =>
      path.endsWith(".loadout-displaced")
        ? Promise.reject(new Error("EIO: i/o error"))
        : look(path, options)) as typeof lstat);
    expect((await engine.getLibraryOverview()).leftovers).toHaveLength(1);
  });

  it("mentions a link it can't delete, wherever that leads", async () => {
    await installCopies();
    const empty = join(sandbox.rootDir, "empty");
    await mkdir(empty);
    await removePath(claudeFolder());
    await linkFolder(empty, claudeFolder());
    const engine = sandbox.launchEngine();
    const agreedVersion = await sandbox.modifiedVersionIn(
      "claude-code",
      "pdf-tools"
    );
    vi.mocked(unlink).mockRejectedValue(new Error("EIO: i/o error"));
    await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion });
    expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);
    expect((await engine.getLibraryOverview()).leftovers).toMatchObject([
      { skillName: "pdf-tools" },
    ]);
  });

  it("says both what it lost and where the rest is", async () => {
    const { engine, notes } = await prepareLinkedFolders();
    const reference = { targetId: "claude-code", name: "notes" } as const;
    const asked = await engine.removeUnmanagedSkill(reference);

    if (asked.kind !== "unmanaged-skill") {
      throw new Error("Deleted unasked.");
    }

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

    if (asked.kind !== "unmanaged-skill") {
      throw new Error("Deleted unasked.");
    }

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

      if (asked.kind !== "unmanaged-skill") {
        throw new Error("Deleted unasked.");
      }

      const agreedVersion = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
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
        await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion })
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

    if (asked.kind !== "unmanaged-skill") {
      throw new Error("Deleted unasked.");
    }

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
      ...localChange,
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

    if (asked.kind !== "unmanaged-skill") {
      throw new Error("Deleted unasked.");
    }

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

      if (asked.kind !== "unmanaged-skill") {
        throw new Error("Deleted unasked.");
      }

      await expect(
        engine.removeUnmanagedSkill({
          ...reference,
          agreedVersion: asked.version,
        })
      ).rejects.toThrow(`Some files in ${notes} can't be deleted (EIO`);
    }

    expect(await filesIn(notes)).toEqual({
      "SKILL.md": "my notes Skill",
      ...localChange,
    });
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "pdf-tools"]);
  });
});
