// oxlint-disable-next-line no-restricted-imports -- `rename` is only read as the mock below.
import { lstat, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "./api";
import { useCoreSandbox, type HiddenAiTool } from "./testing/core-sandbox";
import { resetFsMocks } from "./testing/fs-mocks";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { pdfToolsFiles, slidesFiles } from "./testing/skill-fixtures";
import {
  claudeCode,
  cursor,
  chartsFiles,
  findClaudeCode,
} from "./testing/claude-code-target";

vi.mock("node:fs/promises", async (importOriginal) => {
  const { mockFs } = await import("./testing/fs-mocks");

  return mockFs(await importOriginal());
});

afterEach(resetFsMocks);
afterEach(() => {
  hiddenClaude = undefined;
});

const sandbox = useCoreSandbox();
let hiddenClaude: HiddenAiTool | undefined;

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

function claudeCopy() {
  return sandbox.skillFolderIn("claude-code", "pdf-tools");
}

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

    function cleanUp(...expectedSkills: string[]) {
      return engine.removeManagedSkillsFromTarget({
        targetId: "claude-code",
        disableTarget: true,
        expectedSkills,
      });
    }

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
