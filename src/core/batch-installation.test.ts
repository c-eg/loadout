// oxlint-disable-next-line no-restricted-imports -- `rename` is only read as the mock below.
import { readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstallProgress, InstallSkillRequest } from "./api";
import { useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsSkill,
  skillMarkdown,
} from "./testing/skill-fixtures";

// Keep real staging, placement and manifest I/O, injecting failures only at
// the filesystem's rename boundary.
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();

  return { ...fs, rename: vi.fn<typeof fs.rename>(fs.rename) };
});
afterEach(() => {
  vi.mocked(rename).mockReset();
  vi.restoreAllMocks();
});

const sandbox = useCoreSandbox();
const originalFiles = { "SKILL.md": "my own version", "notes.txt": "keep me" };

async function prepareBatch() {
  await sandbox.enableTargets("cursor");
  const original = await sandbox.seedTargetFolder(
    "cursor",
    "pdf-tools",
    originalFiles
  );
  sandbox.github.publish("acme/skills", {
    files: {
      "first/SKILL.md": pdfToolsSkill,
      "second/SKILL.md": skillMarkdown(
        "name: release-notes\ndescription: Drafts notes."
      ),
    },
  });
  const engine = sandbox.launchEngine();
  const preview = await engine.previewSource("acme/skills");
  const version = await sandbox.versionOf("cursor", "pdf-tools");
  const requests = preview.skills.map(
    ({ source, name }): InstallSkillRequest => ({
      source,
      targetIds: ["cursor"],
      replacing: name === "pdf-tools" ? { cursor: version } : {},
    })
  );

  return { original, engine, requests };
}

function duringSecondDownload(change: () => Promise<void>) {
  const fetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (String(input).endsWith("/second/SKILL.md")) {
      await change();
    }

    return fetch(input, init);
  });
}

async function failSecondPlacement(failRestore: boolean) {
  await sandbox.installSkill(
    "acme/old",
    {
      "SKILL.md": skillMarkdown("name: old\ndescription: Existing Skill."),
    },
    []
  );
  const manifest = join(sandbox.dataDir, "library.json");
  const before = await readFile(manifest);
  const { original, engine, requests } = await prepareBatch();
  const second = join(sandbox.skillsFolderOf("cursor"), "release-notes");
  const fs =
    await vi.importActual<typeof import("node:fs/promises")>(
      "node:fs/promises"
    );
  let backup = "";
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (from === original) {
      backup ||= String(to);
    }

    if (to === second) {
      throw new Error("second placement failed");
    }

    if (failRestore && from === backup) {
      throw new Error("restore failed");
    }

    return fs.rename(from, to);
  });
  const result = engine.installSkills(requests);
  await expect(result).rejects.toThrow("second placement failed");
  expect(backup).not.toBe("");
  expect(await readFile(manifest)).toEqual(before);
  expect(await readdir(join(sandbox.dataDir, "library"))).toEqual(["old"]);

  return { result, original, backup };
}

describe("batch placement", () => {
  it("reports files downloaded across Skills before placing the batch", async () => {
    const { engine, requests } = await prepareBatch();
    const progress: InstallProgress[] = [];
    duringSecondDownload(async () => {
      expect(progress).toEqual([
        { kind: "downloading", skillIndex: 0, downloadedFiles: 0 },
        { kind: "downloading", skillIndex: 0, downloadedFiles: 1 },
        { kind: "downloading", skillIndex: 1, downloadedFiles: 1 },
      ]);
    });
    await engine.installSkills(requests, (step) => progress.push(step));
    expect(progress.slice(-2)).toEqual([
      { kind: "downloading", skillIndex: 1, downloadedFiles: 2 },
      { kind: "placing" },
    ]);
  });

  it("preserves edits made to a replacement before a later Target fails", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const files = { "SKILL.md": pdfToolsSkill };
    await sandbox.installSkill("acme/pdf-tools", files, [
      "claude-code",
      "cursor",
    ]);
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: { ...files, guide: "new" },
    });
    await engine.checkForUpdates();
    const first = sandbox.skillFolderIn("claude-code", "pdf-tools");
    const last = sandbox.skillFolderIn("cursor", "pdf-tools");
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === last) {
        await fs.writeFile(join(first, "local"), "keep this");
        throw new Error("Cursor is busy");
      }

      return fs.rename(from, to);
    });
    await expect(
      engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
    ).rejects.toThrow(/Original preserved at/);
    expect(await filesIn(first)).toEqual({
      ...files,
      guide: "new",
      local: "keep this",
    });
    expect(await filesIn(last)).toEqual(files);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(files);
  });
  it("rolls back the update when a synced Target changes during the folder swap", async () => {
    await sandbox.enableTargets("cursor");
    const files = { "SKILL.md": pdfToolsSkill };
    const installed = await sandbox.installSkill("acme/pdf-tools", files, [
      "cursor",
    ]);
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: { ...files, guide: "incoming" },
    });
    await engine.checkForUpdates();
    const folder = sandbox.skillFolderIn("cursor", "pdf-tools");
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    let exposed = false;
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === folder) {
        await fs.writeFile(join(folder, "notes"), "mine");
      }

      await fs.rename(from, to);

      if (to === folder && (await readdir(folder)).includes("guide")) {
        exposed = true;
      }
    });
    await expect(
      engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
    ).rejects.toThrow(/changed during the update/);
    expect(await filesIn(folder)).toEqual({ ...files, notes: "mine" });
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(files);
    expect((await engine.listLibrarySkills())[0]?.source).toEqual(
      installed.source
    );
    expect(exposed).toBe(false);
  });

  it("keeps edits made to a new copy before a later one in the batch fails", async () => {
    await sandbox.enableTargets("cursor");

    for (const name of ["alpha", "beta"]) {
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), []);
    }

    const engine = sandbox.launchEngine();
    const alpha = sandbox.skillFolderIn("cursor", "alpha");
    const beta = sandbox.skillFolderIn("cursor", "beta");
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to !== beta) {
        return fs.rename(from, to);
      }

      await writeFile(join(alpha, "mine.md"), "personal notes");
      throw new Error("beta is locked");
    });
    const result = engine.turnOnSkills({
      targetId: "cursor",
      skillNames: ["alpha", "beta"],
    });
    await expect(result).rejects.toThrow("beta is locked");
    await expect(result).rejects.toThrow(
      `Recovery incomplete for ${alpha} (The new copy was modified, so it was kept.)`
    );
    expect(await filesIn(alpha)).toEqual({
      ...namedSkillFiles("alpha"),
      "mine.md": "personal notes",
    });
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual(["alpha"]);
  });

  it("says where a modified new copy is if it can't be put back", async () => {
    await sandbox.enableTargets("cursor");

    for (const name of ["alpha", "beta"]) {
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), []);
    }

    const engine = sandbox.launchEngine();
    const alpha = sandbox.skillFolderIn("cursor", "alpha");
    const beta = sandbox.skillFolderIn("cursor", "beta");
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    let aside = "";
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to === beta) {
        await writeFile(join(alpha, "mine.md"), "personal notes");
        throw new Error("beta is locked");
      }

      if (aside && to === alpha) {
        throw new Error("alpha is locked");
      }

      await fs.rename(from, to);

      if (from === alpha) {
        aside = String(to);
      }
    });
    const result = engine.turnOnSkills({
      targetId: "cursor",
      skillNames: ["alpha", "beta"],
    });
    await expect(result).rejects.toThrow("Modified new copy preserved at");
    await expect(result).rejects.toThrow(aside);
    expect(await filesIn(aside)).toEqual({
      ...namedSkillFiles("alpha"),
      "mine.md": "personal notes",
    });
  });

  it("keeps edits made to a replacement, and the folder it replaced, when a later copy fails", async () => {
    const { original, engine, requests } = await prepareBatch();
    const second = sandbox.skillFolderIn("cursor", "release-notes");
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    let backup = "";
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === original) {
        backup ||= String(to);
      }

      if (to !== second) {
        return fs.rename(from, to);
      }

      await writeFile(join(original, "mine.md"), "personal notes");
      throw new Error("release-notes is locked");
    });
    await expect(engine.installSkills(requests)).rejects.toThrow(backup);
    expect(await filesIn(original)).toEqual({
      "SKILL.md": pdfToolsSkill,
      "mine.md": "personal notes",
    });
    expect(await filesIn(backup)).toEqual(originalFiles);
  });

  it("honors a Target disabled during the last download", async () => {
    const { original, engine, requests } = await prepareBatch();
    duringSecondDownload(async () => {
      await engine.setTargetEnabled("cursor", false);
    });
    await expect(engine.installSkills(requests)).rejects.toThrow(
      "Loadout isn't managing Skills for Cursor."
    );
    expect(await filesIn(original)).toEqual(originalFiles);
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "pdf-tools",
    ]);
  });

  it("pauses placement when a Skills Folder starts overlapping another Target during download", async () => {
    const { original, engine, requests } = await prepareBatch();
    await sandbox.installAiTool("claude-code");
    duringSecondDownload(() =>
      linkFolder(
        sandbox.skillsFolderOf("cursor"),
        sandbox.skillsFolderOf("claude-code")
      )
    );
    await expect(engine.installSkills(requests)).rejects.toThrow("both use");
    expect(await filesIn(original)).toEqual(originalFiles);
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("stops the batch if a folder approved for replacement disappears during download", async () => {
    const { original, engine, requests } = await prepareBatch();
    duringSecondDownload(() => removePath(original));
    await expect(engine.installSkills(requests)).rejects.toThrow(
      "Cursor no longer has a folder named pdf-tools"
    );
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });

  it("leaves an earlier folder alone when it loses SKILL.md during a later download", async () => {
    const { original, engine, requests } = await prepareBatch();
    duringSecondDownload(() => unlink(join(original, "SKILL.md")));
    await expect(engine.installSkills(requests)).rejects.toThrow(
      "isn't a Skill"
    );
    expect(await filesIn(original)).toEqual({ "notes.txt": "keep me" });
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it.each(["a file was edited", "another folder took its place"])(
    "won't replace a folder the user agreed to replace once %s",
    async (change) => {
      const { original, engine, requests } = await prepareBatch();
      const later = { ...originalFiles, "notes.txt": "written since" };
      duringSecondDownload(async () => {
        if (change !== "a file was edited") {
          await removePath(original);
        }

        await sandbox.seedTargetFolder("cursor", "pdf-tools", later);
      });
      await expect(engine.installSkills(requests)).rejects.toThrow(
        "Cursor's folder named pdf-tools changed after you chose to replace it"
      );
      expect(await filesIn(original)).toEqual(later);
      expect(await engine.listLibrarySkills()).toEqual([]);
    }
  );

  it("puts a folder back if it was edited in the moment before it was replaced", async () => {
    const { original, engine, requests } = await prepareBatch();
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === original) {
        await writeFile(join(original, "notes.txt"), "written since");
      }

      return fs.rename(from, to);
    });
    await expect(engine.installSkills(requests)).rejects.toThrow(
      "changed after you chose to replace it"
    );
    expect(await filesIn(original)).toEqual({
      ...originalFiles,
      "notes.txt": "written since",
    });
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("still replaces a folder the file manager only looked at", async () => {
    const { original, engine, requests } = await prepareBatch();
    await writeFile(join(original, "desktop.ini"), "[.ShellClassInfo]");
    await engine.installSkills(requests);
    expect(await filesIn(original)).toEqual({ "SKILL.md": pdfToolsSkill });
  });

  it("rechecks the folder moved during replacement and restores it if its entry point disappeared", async () => {
    const { original, engine, requests } = await prepareBatch();
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === original) {
        await unlink(join(original, "SKILL.md"));
      }

      return fs.rename(from, to);
    });
    await expect(engine.installSkills(requests)).rejects.toThrow(
      "changed after you chose to replace it"
    );
    expect(await filesIn(original)).toEqual({ "notes.txt": "keep me" });
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "pdf-tools",
    ]);
  });

  it("preserves the displaced original if both the swap and its immediate recovery fail", async () => {
    const { original, engine, requests } = await prepareBatch();
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    let backup = "";
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === original) {
        backup = String(to);
      }

      if (to === original) {
        throw new Error(from === backup ? "restore failed" : "swap failed");
      }

      return fs.rename(from, to);
    });
    const result = engine.installSkills(requests);
    await expect(result).rejects.toThrow(
      `swap failed Recovery incomplete for ${original} (restore failed)`
    );
    expect(backup).not.toBe("");
    await expect(result).rejects.toThrow(backup);
    expect(await filesIn(backup)).toEqual(originalFiles);
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("restores the original files and manifest after a later placement fails", async () => {
    const { original } = await failSecondPlacement(false);
    expect(await filesIn(original)).toEqual(originalFiles);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "pdf-tools",
    ]);
  });

  it("names the affected folder and preserved original when rollback fails", async () => {
    const { result, original, backup } = await failSecondPlacement(true);
    await expect(result).rejects.toThrow(
      `Recovery incomplete for ${original} (restore failed)`
    );
    await expect(result).rejects.toThrow(backup);
    expect(await filesIn(backup)).toEqual(originalFiles);
  });
});
