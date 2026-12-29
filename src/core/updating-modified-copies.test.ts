import {
  open,
  readdir,
  readFile,
  // oxlint-disable-next-line no-restricted-imports -- Only read as the mock below.
  rename,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { delayBranchResponse, useCoreSandbox } from "./testing/core-sandbox";
import { resetFsMocks } from "./testing/fs-mocks";
import { filesIn, removePath } from "./testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "./testing/skill-fixtures";
import {
  modifiedCopies,
  repository,
  claudeCopy,
  localChange,
  realFs,
  copyState,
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
  libraryFolder,
  installCopies,
  findRevision,
  saveDuringDeletion,
} = modifiedCopies(sandbox);

describe("updating a Skill with Modified copies", () => {
  it("replaces or keeps the edits the user decided about, in one go", async () => {
    await installCopies({ modifiedIn: ["claude-code"] });
    const engine = sandbox.launchEngine();
    const update = await findRevision(engine);
    const version = await sandbox.modifiedVersionIn("claude-code", "pdf-tools");
    const copies = [{ targetId: "claude-code" as const, version }];

    expect(
      await engine.updateSkills([
        { ...update, modifiedCopies: { answer: "replace", copies } },
      ])
    ).toMatchObject({ kind: "updated" });

    for (const targetId of ["claude-code", "cursor"] as const) {
      expect(await copyState(engine, targetId)).toBe("synced");
      expect(
        await filesIn(sandbox.skillFolderIn(targetId, "pdf-tools"))
      ).toEqual(revisedPdfToolsFiles);
    }

    await sandbox.seedTargetFolder("claude-code", "pdf-tools", localChange);
    const again = sandbox.github.publish(repository, { files: pdfToolsFiles });
    const later = sandbox.launchEngine(undefined, () => Date.now() + 120_000);
    await later.checkForUpdates();
    expect(
      await later.updateSkills([
        {
          skillName: "pdf-tools",
          commitSha: again.commitSha,
          modifiedCopies: {
            answer: "keep",
            copies: [{ targetId: "claude-code" }],
          },
        },
      ])
    ).toEqual({
      kind: "updated",
      keptModifiedCopies: [{ id: "claude-code", name: "Claude Code" }],
    });
    expect(await copyState(later, "claude-code")).toBeUndefined();
    expect(await filesIn(claudeFolder())).toEqual({
      ...revisedPdfToolsFiles,
      ...localChange,
    });
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });

  it("updates nothing, and downloads nothing, until the user has decided about edits as they are now", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/slides", namedSkillFiles("slides"), []);
    await installCopies({ modifiedIn: ["claude-code"] });
    const engine = sandbox.launchEngine();
    const slides = sandbox.github.publish("acme/slides", {
      files: { ...namedSkillFiles("slides"), "new.md": "new" },
    });
    const update = await findRevision(engine);
    const version = await sandbox.modifiedVersionIn("claude-code", "pdf-tools");
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      "later.md": "later",
    });
    const requests = sandbox.github.branchRequests.length;

    expect(
      await engine.updateSkills([
        { skillName: "slides", commitSha: slides.commitSha },
        {
          ...update,
          modifiedCopies: {
            answer: "replace",
            copies: [{ targetId: "claude-code", version }],
          },
        },
      ])
    ).toEqual({ kind: "undecided" });

    expect(sandbox.github.branchRequests).toHaveLength(requests);
    expect(await filesIn(claudeFolder())).toEqual({
      ...pdfToolsFiles,
      ...localChange,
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
      await installCopies({ modifiedIn: ["claude-code"] });
      await sandbox.seedTargetFolder("claude-code", "pdf-tools", templates);
      const engine = sandbox.launchEngine();
      const update = await findRevision(engine);
      const version = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
      const stop = await saveDuringDeletion(what);
      expect(
        await engine.updateSkills([
          {
            ...update,
            modifiedCopies: {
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
      await installCopies({ modifiedIn: ["claude-code"] });
      const engine = sandbox.launchEngine();
      const update = await findRevision(engine);
      const version = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
      const { rename: move, open: openFile } = await realFs();
      const program = await openFile(join(claudeFolder(), "notes.md"), "a");
      const modified = 1_700_000_000;
      await program.utimes(modified, modified);
      let doomed: unknown;
      vi.mocked(rename).mockImplementation(async (from, to) => {
        await move(from, to);

        if (String(from).endsWith(join(".loadout-displaced", "notes.md"))) {
          doomed = to;
        }
      });
      vi.mocked(open).mockImplementation(async (path, ...rest) => {
        const file = await openFile(path, ...rest);

        if (path !== doomed) {
          return file;
        }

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
          modifiedCopies: {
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
    await installCopies();
    await removePath(claudeFolder());
    await writeFile(claudeFolder(), "all in one file");
    const engine = sandbox.launchEngine();
    const agreedVersion = await sandbox.modifiedVersionIn(
      "claude-code",
      "pdf-tools"
    );
    const { rename: move } = await realFs();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      await move(from, to);

      if (from === claudeFolder()) {
        await writeFile(claudeFolder(), "saved just now", { flag: "wx" });
      }
    });

    const result = engine.restoreTargetCopy({ ...claudeCopy, agreedVersion });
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
      await installCopies({ modifiedIn: ["claude-code"] });
      const update = await findRevision(sandbox.launchEngine());
      const version = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
      const download = delayBranchResponse(sandbox);
      const engine = sandbox.launchEngine();
      const updating = engine.updateSkills([
        {
          ...update,
          modifiedCopies: {
            answer: "replace",
            copies: [{ targetId: "claude-code", version }],
          },
        },
      ]);
      await download.started;

      if (what === "deletes") {
        await removePath(claudeFolder());
      } else {
        await writeFile(join(claudeFolder(), "later.md"), "later");
      }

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
                ...localChange,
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
      await installCopies({ modifiedIn: ["claude-code", "cursor"] });
      const engine = sandbox.launchEngine();
      const update = await findRevision(engine);
      const cursorFolder = sandbox.skillFolderIn("cursor", "pdf-tools");
      const manifest = join(sandbox.dataDir, "library.json");
      const before = await readFile(manifest, "utf8");
      const copies = await Promise.all(
        (["claude-code", "cursor"] as const).map(async (targetId) => ({
          targetId,
          version: await sandbox.modifiedVersionIn(targetId, "pdf-tools"),
        }))
      );
      const { rename: move } = await realFs();
      let displaced = "";
      vi.mocked(rename).mockImplementation(async (from, to) => {
        if (from === claudeFolder()) {
          displaced ||= String(to);
        }

        if (from === cursorFolder) {
          if (problem === "a later copy can't be replaced") {
            throw new Error("Cursor is busy");
          }

          await writeFile(join(displaced, "later.md"), "later");
        }

        return move(from, to);
      });

      await expect(
        engine.updateSkills([
          { ...update, modifiedCopies: { answer: "replace", copies } },
        ])
      ).rejects.toThrow(
        problem === "a later copy can't be replaced"
          ? "Cursor is busy"
          : "changed after you chose to replace it"
      );

      expect(await filesIn(claudeFolder())).toEqual({
        ...pdfToolsFiles,
        ...localChange,
        ...(problem === "a later copy can't be replaced"
          ? {}
          : { "later.md": "later" }),
      });
      expect(await filesIn(cursorFolder)).toEqual({
        ...pdfToolsFiles,
        ...localChange,
      });
      expect(await filesIn(libraryFolder())).toEqual(pdfToolsFiles);
      expect(await readFile(manifest, "utf8")).toBe(before);
      expect((await engine.listLibrarySkills())[0]?.update).toMatchObject({
        kind: "available",
      });
    }
  );
});
