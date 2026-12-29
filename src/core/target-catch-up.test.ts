// oxlint-disable-next-line no-restricted-imports -- `rename` is only read as the mock below.
import { readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { resetFsMocks } from "./testing/fs-mocks";
import { filesIn } from "./testing/folder-files";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
} from "./testing/skill-fixtures";
import { claudeCode } from "./testing/claude-code-target";

vi.mock("node:fs/promises", async (importOriginal) => {
  const { mockFs } = await import("./testing/fs-mocks");

  return mockFs(await importOriginal());
});

afterEach(resetFsMocks);

const sandbox = useCoreSandbox();

async function updateWhileCursorIsAway() {
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
  const hiddenCursor = await sandbox.hideAiTool("cursor");
  const engine = sandbox.launchEngine();
  const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
    files: revisedPdfToolsFiles,
  });
  await engine.checkForUpdates();
  await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  await hiddenCursor.restore();

  return {
    engine,
    cursorCopy: sandbox.skillFolderIn("cursor", "pdf-tools"),
    fs: await vi.importActual<typeof import("node:fs/promises")>(
      "node:fs/promises"
    ),
  };
}

describe("while a copy in another Target can't catch up with the Library", () => {
  it.each([
    { what: "a Skills Folder", inside: "", unseen: [{ targetId: "cursor" }] },
    {
      what: "one folder in it",
      inside: "notes",
      unseen: [{ targetId: "cursor", skillName: "notes" }],
    },
  ])(
    "says so if it can't look into $what, instead of calling it empty",
    async ({ inside, unseen }) => {
      await sandbox.enableTargets("claude-code", "cursor");

      for (const id of ["claude-code", "cursor"] as const) {
        await sandbox.seedTargetFolder(id, "notes", {
          "SKILL.md": "my notes Skill",
        });
      }

      const engine = sandbox.launchEngine();
      const fs =
        await vi.importActual<typeof import("node:fs/promises")>(
          "node:fs/promises"
        );
      vi.mocked(readdir).mockImplementation(((path: string, options: object) =>
        path === join(sandbox.skillsFolderOf("cursor"), inside)
          ? Promise.reject(new Error("EBUSY"))
          : fs.readdir(path, options)) as typeof readdir);
      expect(await engine.getLibraryOverview()).toMatchObject({
        unmanagedSkills: [{ name: "notes", target: claudeCode }],
        unseen,
      });
      await resetFsMocks();
      const overview = await engine.getLibraryOverview();
      expect(overview.unmanagedSkills).toHaveLength(2);
      expect(overview).not.toHaveProperty("unseen");
    }
  );

  it("says where the old copy is if it can't be put back", async () => {
    await sandbox.enableTargets("cursor");
    const { engine, cursorCopy, fs } = await updateWhileCursorIsAway();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to === join(sandbox.dataDir, "library.json")) {
        throw new Error("ENOSPC: no space left on device");
      }

      if (to === cursorCopy && String(from).endsWith(".loadout-displaced")) {
        throw new Error("EIO: i/o error");
      }

      return fs.rename(from, to);
    });
    // It is still said after this look, which nobody may have waited for.
    await engine.getLibraryOverview();
    vi.mocked(rename).mockReset();
    expect(await engine.getLibraryOverview()).toMatchObject({
      warnings: [
        expect.stringMatching(
          /^Loadout couldn't bring pdf-tools up to date in Cursor\. ENOSPC.*Original preserved at .*\.loadout-displaced\.$/
        ),
      ],
      skills: [
        { name: "pdf-tools", activeTargets: [{ copy: "missing" }] },
        { name: "slides", activeTargets: [{ copy: "synced" }] },
      ],
    });
  });

  it("stays as placed, says so, and leaves everything else working", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const { engine, cursorCopy, fs } = await updateWhileCursorIsAway();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === cursorCopy) {
        throw new Error("EIO: i/o error");
      }

      return fs.rename(from, to);
    });

    for (let look = 0; look < 2; look++) {
      const { outdated, skills } = await engine.getLibraryOverview();
      expect(outdated).toBe(true);
      expect(skills).toMatchObject([
        { name: "pdf-tools", activeTargets: [{ copy: "synced" }] },
        { name: "slides", activeTargets: [{ copy: "synced" }] },
      ]);
      expect(await filesIn(cursorCopy)).toEqual(pdfToolsFiles);
    }

    await engine.openUnmanagedSkillFolder({
      targetId: "claude-code",
      name: "notes",
    });
    expect(sandbox.openedFolders).toEqual([notes]);
    expect(
      await engine.findPlacementConflicts(["notes"], ["claude-code"])
    ).toEqual([
      {
        kind: "unmanaged-skill",
        skillName: "notes",
        target: claudeCode,
        version: expect.any(String),
      },
    ]);
    await engine.setTargetEnabled("cursor", false);
    expect(await engine.getLibraryOverview()).not.toHaveProperty("outdated");

    vi.mocked(rename).mockReset();
    await engine.setTargetEnabled("cursor", true);
    expect(await engine.getLibraryOverview()).not.toHaveProperty("outdated");
    expect(await filesIn(cursorCopy)).toEqual(revisedPdfToolsFiles);
  });
});
