// oxlint-disable-next-line no-restricted-imports -- `rename` is only read as the mock below.
import { lstat, readdir, readFile, rename, stat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "./api";
import { useCoreSandbox, type HiddenAiTool } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "./testing/skill-fixtures";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    lstat: vi.fn<typeof fs.lstat>(fs.lstat),
    readdir: vi.fn<typeof fs.readdir>(fs.readdir),
    readFile: vi.fn<typeof fs.readFile>(fs.readFile),
    rename: vi.fn<typeof fs.rename>(fs.rename),
    stat: vi.fn<typeof fs.stat>(fs.stat),
  };
});

async function resetFsMocks() {
  const fs =
    await vi.importActual<typeof import("node:fs/promises")>(
      "node:fs/promises"
    );
  vi.mocked(lstat).mockImplementation(fs.lstat).mockClear();
  vi.mocked(readdir).mockImplementation(fs.readdir).mockClear();
  vi.mocked(readFile).mockImplementation(fs.readFile).mockClear();
  vi.mocked(rename).mockImplementation(fs.rename).mockClear();
  vi.mocked(stat).mockImplementation(fs.stat).mockClear();
}

afterEach(async () => {
  await resetFsMocks();
  hiddenClaude = undefined;
});

function isSameOrInside(folder: string, candidate: unknown): boolean {
  const rel = relative(folder, String(candidate));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function isStrictlyInside(folder: string, candidate: unknown): boolean {
  const rel = relative(folder, String(candidate));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

const sandbox = useCoreSandbox();
let hiddenClaude: HiddenAiTool | undefined;

const claudeCode = { id: "claude-code", name: "Claude Code" };
const cursor = { id: "cursor", name: "Cursor" };

const chartsFiles = {
  "SKILL.md": skillMarkdown("name: charts\ndescription: Draw charts."),
};

async function findClaudeCode(engine: CoreEngine) {
  return (await engine.listTargets()).find(({ id }) => id === "claude-code");
}

// Skills Loadout still records there, whatever their copies look like now.
async function recordedInClaudeCode(engine: CoreEngine) {
  return (await engine.listLibrarySkills())
    .filter(({ activeTargets }) =>
      activeTargets.some(({ id }) => id === "claude-code")
    )
    .map(({ name }) => name);
}

interface UnavailableTarget {
  // Makes Claude Code unavailable and returns an engine that sees it so.
  interrupt(): Promise<CoreEngine>;
  // Where Claude Code's copy of pdf-tools sits while it is unavailable.
  copyWhileUnavailable(): string;
  refusal: string | RegExp;
}

const claudeCopy = () => sandbox.skillFolderIn("claude-code", "pdf-tools");

const unavailableClaudeCode = {
  disabled: {
    async interrupt() {
      const engine = sandbox.launchEngine();
      await engine.setTargetEnabled("claude-code", false);
      return engine;
    },
    copyWhileUnavailable: claudeCopy,
    refusal: "Loadout isn't managing Skills for Claude Code.",
  },
  undetected: {
    async interrupt() {
      hiddenClaude = await sandbox.hideAiTool("claude-code");
      return sandbox.launchEngine();
    },
    copyWhileUnavailable: () =>
      join(hiddenClaude!.movedFolder, "skills", "pdf-tools"),
    refusal: "Loadout isn't managing Skills for Claude Code.",
  },
  "paused by a Skills Folder clash": {
    async interrupt() {
      return sandbox.launchEngineWithOpenCodeClash("claude-code");
    },
    copyWhileUnavailable: claudeCopy,
    refusal: "Claude Code and OpenCode both use",
  },
  "enabled while another Skills Folder overlaps Loadout's data folder": {
    async interrupt() {
      await sandbox.installAiTool("cursor");
      await linkFolder(sandbox.dataDir, sandbox.skillsFolderOf("cursor"));
      return sandbox.launchEngine();
    },
    copyWhileUnavailable: claudeCopy,
    refusal: /overlaps.*data folder/,
  },
} satisfies Record<string, UnavailableTarget>;

describe("removing all Managed Skills from a Target", () => {
  it("deletes only Synced copies, keeping the Target enabled, every Managed Skill in the Library, Unmanaged Skills and other folders", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const drafts = await sandbox.seedTargetFolder("claude-code", "drafts", {
      "todo.txt": "later",
    });
    const engine = sandbox.launchEngine();

    const cleanup = await engine.removeManagedSkillsFromTarget({
      targetId: "claude-code",
    });

    expect(cleanup).toEqual({
      target: expect.objectContaining({
        ...claudeCode,
        enabled: true,
      }),
      removedSkills: ["pdf-tools", "slides"],
      keptModifiedCopies: [],
    });
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["drafts", "notes"]);
    expect(await filesIn(notes)).toEqual({ "SKILL.md": "my notes Skill" });
    expect(await filesIn(drafts)).toEqual({ "todo.txt": "later" });
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
    const restarted = sandbox.launchEngine();
    expect(await restarted.listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [{ ...cursor, copy: "synced" }] },
      { name: "slides", activeTargets: [] },
    ]);
    expect(await findClaudeCode(restarted)).toMatchObject({ enabled: true });
  });

  it("keeps and reports Modified copies, still managing them, and stops tracking Missing copies", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    const modifiedCopy = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      {
        "reference/forms.md": "# My own form notes",
      }
    );
    await removePath(sandbox.skillFolderIn("claude-code", "slides"));
    const engine = sandbox.launchEngine();

    const cleanup = await engine.removeManagedSkillsFromTarget({
      targetId: "claude-code",
    });

    expect(cleanup).toMatchObject({
      target: { enabled: true },
      removedSkills: [],
      keptModifiedCopies: ["pdf-tools"],
    });
    expect(await recordedInClaudeCode(engine)).toEqual(["pdf-tools"]);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([
      "pdf-tools",
    ]);
    expect(await filesIn(modifiedCopy)).toEqual({
      ...pdfToolsFiles,
      "reference/forms.md": "# My own form notes",
    });
    expect(await engine.listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        activeTargets: [{ ...claudeCode, copy: "modified" }],
      },
      { name: "slides", activeTargets: [] },
    ]);
    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([]);
  });

  it("treats a copy replaced by a folder link as Modified, leaving the link and its files alone", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const copy = sandbox.skillFolderIn("claude-code", "pdf-tools");
    await removePath(copy);
    // The linked files match the Library, so only the link itself can mark
    // this copy as Modified.
    const personal = await sandbox.seedTargetFolder(
      "cursor",
      "personal",
      pdfToolsFiles
    );
    await linkFolder(personal, copy);

    const cleanup = await sandbox
      .launchEngine()
      .removeManagedSkillsFromTarget({ targetId: "claude-code" });

    expect(cleanup.keptModifiedCopies).toEqual(["pdf-tools"]);
    expect((await lstat(copy)).isSymbolicLink()).toBe(true);
    expect(await filesIn(personal)).toEqual(pdfToolsFiles);
  });

  it.each(Object.entries(unavailableClaudeCode))(
    "refuses to touch a Target that is %s",
    async (_, { interrupt, copyWhileUnavailable, refusal }) => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
        "claude-code",
      ]);
      const engine = await interrupt();

      await expect(
        engine.removeManagedSkillsFromTarget({ targetId: "claude-code" })
      ).rejects.toThrow(refusal);
      expect(await filesIn(copyWhileUnavailable())).toEqual(pdfToolsFiles);
      expect(await recordedInClaudeCode(engine)).toEqual(["pdf-tools"]);
    }
  );
});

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
      for (const id of ["claude-code", "cursor"] as const)
        await sandbox.seedTargetFolder(id, "notes", {
          "SKILL.md": "my notes Skill",
        });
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
      if (to === join(sandbox.dataDir, "library.json"))
        throw new Error("ENOSPC: no space left on device");
      if (to === cursorCopy && String(from).endsWith(".loadout-displaced"))
        throw new Error("EIO: i/o error");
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

  it("stays as placed, says why, and leaves everything else working", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const { engine, cursorCopy, fs } = await updateWhileCursorIsAway();
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === cursorCopy)
        throw new Error("EIO: i/o error, rename 'somewhere'");
      return fs.rename(from, to);
    });

    for (let look = 0; look < 2; look++) {
      const { outdated, skills } = await engine.getLibraryOverview();
      expect(outdated).toEqual([
        {
          skillNames: ["pdf-tools"],
          target: { id: "cursor", name: "Cursor" },
          reason: "EIO: i/o error",
        },
      ]);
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

describe("disabling a Target and cleaning up its Managed Skills", () => {
  it("deletes Synced copies and disables the Target, keeping Modified copies protected once it is enabled again", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    await sandbox.installSkill("acme/charts", chartsFiles, ["claude-code"]);
    const modifiedCopy = await sandbox.seedTargetFolder(
      "claude-code",
      "slides",
      {
        "notes.md": "mine",
      }
    );
    await removePath(sandbox.skillFolderIn("claude-code", "charts"));
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const engine = sandbox.launchEngine();

    const cleanup = await engine.removeManagedSkillsFromTarget({
      targetId: "claude-code",
      disableTarget: true,
    });

    expect(cleanup).toMatchObject({
      target: { ...claudeCode, enabled: false },
      removedSkills: ["pdf-tools"],
      keptModifiedCopies: ["slides"],
    });
    expect(await recordedInClaudeCode(engine)).toEqual(["slides"]);
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["notes", "slides"]);
    expect(await filesIn(notes)).toEqual({ "SKILL.md": "my notes Skill" });
    const restarted = sandbox.launchEngine();
    expect(await findClaudeCode(restarted)).toMatchObject({ enabled: false });

    await restarted.setTargetEnabled("claude-code", true);

    expect(await restarted.listLibrarySkills()).toMatchObject([
      { name: "charts", activeTargets: [] },
      { name: "pdf-tools", activeTargets: [] },
      { name: "slides", activeTargets: [{ ...claudeCode, copy: "modified" }] },
    ]);
    expect(await filesIn(modifiedCopy)).toEqual({
      ...slidesFiles,
      "notes.md": "mine",
    });
    expect(
      await restarted.setSkillActiveInTarget({
        skillName: "slides",
        targetId: "claude-code",
        active: false,
      })
    ).toMatchObject({ kind: "modified-copy" });
  });

  it("disables a Target holding only Modified copies without deleting anything", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const modifiedCopy = await sandbox.seedTargetFolder(
      "claude-code",
      "pdf-tools",
      {
        "notes.md": "mine",
      }
    );

    const cleanup = await sandbox.launchEngine().removeManagedSkillsFromTarget({
      targetId: "claude-code",
      disableTarget: true,
    });

    expect(cleanup).toMatchObject({
      target: { enabled: false },
      removedSkills: [],
      keptModifiedCopies: ["pdf-tools"],
    });
    expect(await filesIn(modifiedCopy)).toEqual({
      ...pdfToolsFiles,
      "notes.md": "mine",
    });
  });

  it("refuses cleanup before deleting anything when other Skills are on than the user saw", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    const engine = sandbox.launchEngine();
    const cleanUp = (...expectedSkills: string[]) =>
      engine.removeManagedSkillsFromTarget({
        targetId: "claude-code",
        disableTarget: true,
        expectedSkills,
      });

    await expect(cleanUp("pdf-tools")).rejects.toThrow(
      "The Skills in Claude Code changed"
    );
    expect(await findClaudeCode(engine)).toMatchObject({ enabled: true });
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["pdf-tools", "slides"]);

    await expect(cleanUp("charts", "slides")).rejects.toThrow(
      "The Skills in Claude Code changed"
    );

    // A deleted copy can come back while the user decides.
    const slides = sandbox.skillFolderIn("claude-code", "slides");
    await removePath(slides);
    await sandbox.seedTargetFolder("claude-code", "slides", slidesFiles);
    await expect(cleanUp("pdf-tools")).rejects.toThrow(
      "The Skills in Claude Code changed"
    );
    expect(await filesIn(slides)).toEqual(slidesFiles);

    await removePath(slides);
    expect(await cleanUp("pdf-tools")).toMatchObject({
      target: { enabled: false },
      removedSkills: ["pdf-tools"],
      keptModifiedCopies: [],
    });
    expect(await recordedInClaudeCode(engine)).toEqual([]);
  });

  it("keeps and restores a copy edited during the displacement rename in Target cleanup", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const copy = claudeCopy();
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === copy) {
        await fs.writeFile(join(copy, "notes.md"), "saved mid-cleanup");
      }
      return fs.rename(from, to);
    });

    const cleanup = await sandbox.launchEngine().removeManagedSkillsFromTarget({
      targetId: "claude-code",
    });

    expect(cleanup).toMatchObject({
      target: { enabled: true },
      removedSkills: [],
      keptModifiedCopies: ["pdf-tools"],
    });
    expect(await filesIn(copy)).toEqual({
      ...pdfToolsFiles,
      "notes.md": "saved mid-cleanup",
    });
  });

  it("preserves the displaced copy and reports its path when restoring a mid-cleanup edit fails", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const copy = claudeCopy();
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    let displaced = "";
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === copy) {
        displaced = String(to);
        await fs.writeFile(join(copy, "notes.md"), "saved mid-cleanup");
      }
      if (displaced && from === displaced) {
        throw new Error("restore blocked");
      }
      return fs.rename(from, to);
    });
    const engine = sandbox.launchEngine();

    await expect(
      engine.removeManagedSkillsFromTarget({
        targetId: "claude-code",
        disableTarget: true,
      })
    ).rejects.toThrow(`Original preserved at ${displaced}`);
    expect(displaced).not.toBe("");
    expect(await filesIn(displaced)).toEqual({
      ...pdfToolsFiles,
      "notes.md": "saved mid-cleanup",
    });
    expect(await findClaudeCode(engine)).toMatchObject({ enabled: true });
    expect(await recordedInClaudeCode(engine)).toEqual(["pdf-tools"]);
  });

  it("keeps and restores a copy edited during the displacement rename when turning off a Skill in a Target", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const copy = claudeCopy();
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === copy) {
        await fs.writeFile(join(copy, "notes.md"), "saved mid-toggle");
      }
      return fs.rename(from, to);
    });
    const engine = sandbox.launchEngine();

    expect(
      await engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "claude-code",
        active: false,
      })
    ).toMatchObject({ kind: "modified-copy" });
    expect(await filesIn(copy)).toEqual({
      ...pdfToolsFiles,
      "notes.md": "saved mid-toggle",
    });
    expect(await recordedInClaudeCode(engine)).toEqual(["pdf-tools"]);
  });

  it("keeps and reports a copy edited during the displacement rename when removing a Skill from the Library", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const copy = claudeCopy();
    const fs =
      await vi.importActual<typeof import("node:fs/promises")>(
        "node:fs/promises"
      );
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (from === copy) {
        await fs.writeFile(join(copy, "notes.md"), "saved mid-removal");
      }
      return fs.rename(from, to);
    });
    const engine = sandbox.launchEngine();

    const removal = await engine.removeSkillFromLibrary("pdf-tools");

    expect(removal).toEqual({ keptModifiedCopies: [claudeCode] });
    expect(await filesIn(copy)).toEqual({
      ...pdfToolsFiles,
      "notes.md": "saved mid-removal",
    });
    expect(await engine.listLibrarySkills()).toEqual([]);
  });
});

describe("disabling a Target and keeping its files", () => {
  it("leaves a Target enabled when onlyIfEmpty is set and Managed Skills are placed", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const engine = sandbox.launchEngine();

    expect(
      await engine.setTargetEnabled("cursor", false, { onlyIfEmpty: true })
    ).toMatchObject({ id: "cursor", enabled: false });
    expect(
      await engine.setTargetEnabled("claude-code", false, { onlyIfEmpty: true })
    ).toMatchObject({
      id: "claude-code",
      enabled: true,
    });
    expect(await findClaudeCode(engine)).toMatchObject({ enabled: true });
  });
  it("disables a Target straight away when every copy there is already gone", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await removePath(sandbox.skillFolderIn("claude-code", "pdf-tools"));
    const target = await sandbox
      .launchEngine()
      .setTargetEnabled("claude-code", false, { onlyIfEmpty: true });
    expect(target).toMatchObject({ enabled: false });
  });

  it("never reads, changes, or deletes anything in its Skills Folder until it is enabled again", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    await sandbox.seedTargetFolder("claude-code", "slides", {
      "notes.md": "mine",
    });
    await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const engine = sandbox.launchEngine();
    const disabled = await engine.setTargetEnabled("claude-code", false);
    const skillsFolder = sandbox.skillsFolderOf("claude-code");
    const before = await filesIn(skillsFolder);
    const slidesCopy = {
      skillName: "slides",
      targetId: "claude-code",
    } as const;
    const notes = { targetId: "claude-code", name: "notes" } as const;
    const refusal = "Loadout isn't managing Skills for Claude Code.";
    sandbox.github.publish("acme/charts", { files: chartsFiles });
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: {
        ...pdfToolsFiles,
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Updated instructions."
        ),
      },
    });

    expect(disabled).toMatchObject({ enabled: false });
    vi.mocked(readFile).mockClear();
    vi.mocked(readdir).mockClear();
    vi.mocked(lstat).mockClear();
    vi.mocked(stat).mockClear();

    const { skills } = await engine.previewSource("acme/charts");
    await expect(
      engine.installSkills([
        { source: skills[0]!.source, targetIds: ["claude-code"] },
      ])
    ).rejects.toThrow(refusal);
    await expect(
      engine.setSkillActiveInTarget({ ...slidesCopy, active: false })
    ).rejects.toThrow(refusal);
    await expect(
      engine.restoreTargetCopy({ ...slidesCopy, replacing: "any version" })
    ).rejects.toThrow(refusal);
    await expect(engine.stopManagingTargetCopy(slidesCopy)).rejects.toThrow(
      refusal
    );
    await expect(engine.removeUnmanagedSkill(notes)).rejects.toThrow(refusal);
    await expect(engine.openUnmanagedSkillFolder(notes)).rejects.toThrow(
      refusal
    );
    await engine.checkForUpdates();
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect(await engine.listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        description: "Updated instructions.",
        activeTargets: [
          { ...claudeCode, copy: "not-checked" },
          { ...cursor, copy: "synced" },
        ],
      },
      {
        name: "slides",
        activeTargets: [{ ...claudeCode, copy: "not-checked" }],
      },
    ]);
    expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([]);
    expect(
      await engine.findPlacementConflicts(["notes"], ["claude-code"])
    ).toEqual([]);
    expect(await engine.removeSkillFromLibrary("slides")).toEqual({
      keptModifiedCopies: [],
    });

    expect(
      vi
        .mocked(readFile)
        .mock.calls.filter(([target]) => isSameOrInside(skillsFolder, target))
    ).toEqual([]);
    expect(
      vi
        .mocked(readdir)
        .mock.calls.filter(([target]) => isSameOrInside(skillsFolder, target))
    ).toEqual([]);
    expect(
      vi
        .mocked(lstat)
        .mock.calls.filter(([target]) => isStrictlyInside(skillsFolder, target))
    ).toEqual([]);
    expect(
      vi
        .mocked(stat)
        .mock.calls.filter(([target]) => isStrictlyInside(skillsFolder, target))
    ).toEqual([]);
    expect(await filesIn(skillsFolder)).toEqual(before);
    expect(sandbox.openedFolders).toEqual([]);
  });
});
