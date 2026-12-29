import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { UpdateProgress } from "./api";
import { type CoreEngine } from "./index";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { useCoreSandbox, type HiddenAiTool } from "./testing/core-sandbox";
import {
  namedSkillFiles,
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";

const revised = {
  "SKILL.md": skillMarkdown(
    "name: pdf-tools\ndescription: Updated instructions."
  ),
  "new.txt": "new",
};

const files = {
  "01/pdf/SKILL.md": pdfToolsSkill,
  "other/SKILL.md": skillMarkdown("name: other\ndescription: Another Skill."),
};

interface TargetLifecycle {
  // Makes Cursor unavailable while keeping its saved enabled choice where the
  // lifecycle allows it.
  interrupt(engine: CoreEngine): Promise<void>;
  // Makes Cursor available again, then lets the engine look at it.
  recover(engine: CoreEngine): Promise<void>;
  // Where Cursor's copy of pdf-tools sits while Cursor is unavailable.
  copyWhileUnavailable(): string;
}

function cursorConfigFolder() {
  return join(sandbox.homeDir, ".cursor");
}

function opencodeSkillsFolder() {
  return join(sandbox.homeDir, ".config", "opencode", "skills");
}

function cursorCopy() {
  return sandbox.skillFolderIn("cursor", "pdf-tools");
}

let hiddenCursor: HiddenAiTool | undefined;

const lifecycles = {
  "explicitly re-enabled": {
    async interrupt(engine) {
      await engine.setTargetEnabled("cursor", false);
    },
    async recover(engine) {
      await engine.setTargetEnabled("cursor", true);
    },
    copyWhileUnavailable: cursorCopy,
  },
  "no longer clashing with another Skills Folder": {
    async interrupt() {
      await mkdir(join(sandbox.homeDir, ".config", "opencode"), {
        recursive: true,
      });
      await linkFolder(
        sandbox.skillsFolderOf("cursor"),
        opencodeSkillsFolder()
      );
    },
    async recover(engine) {
      await removePath(opencodeSkillsFolder());
      await engine.listLibrarySkills();
    },
    copyWhileUnavailable: cursorCopy,
  },
  "detected again": {
    async interrupt() {
      hiddenCursor = await sandbox.hideAiTool("cursor");
    },
    async recover(engine) {
      await hiddenCursor?.restore();
      hiddenCursor = undefined;
      await engine.listLibrarySkills();
    },
    copyWhileUnavailable: () =>
      join(hiddenCursor!.movedFolder, "skills", "pdf-tools"),
  },
} satisfies Record<string, TargetLifecycle>;

async function updateWhileCursorIsUnavailable(lifecycle: TargetLifecycle) {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
  const engine = sandbox.launchEngine();
  await lifecycle.interrupt(engine);
  const { commitSha } = sandbox.github.publish(repository, {
    files: revised,
  });
  await engine.checkForUpdates();
  await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  await engine.listTargets();
  await engine.listLibrarySkills();
  const copy = lifecycle.copyWhileUnavailable();
  expect(await filesIn(copy)).toEqual(pdfToolsFiles);
  // Nothing recreates the folder of an AI tool that went away.
  const cursorDetected = await lstat(cursorConfigFolder()).then(
    () => true,
    () => false
  );
  expect(cursorDetected).toBe(copy === cursorCopy());

  return { engine, copy };
}

async function checkCursorCopy(engine: CoreEngine) {
  const [skill] = await engine.listLibrarySkills();

  return skill?.activeTargets.find(({ id }) => id === "cursor")?.copy;
}

describe.each(Object.entries(lifecycles))(
  "catching up a Target once it is %s",
  (_, lifecycle: TargetLifecycle) => {
    it("updates an unmodified copy from the Library in the same session and keeps Unmanaged Skills", async () => {
      await sandbox.installAiTool("cursor");
      const notes = await sandbox.seedTargetFolder("cursor", "notes", {
        "SKILL.md": "mine",
      });
      const { engine } = await updateWhileCursorIsUnavailable(lifecycle);
      await lifecycle.recover(engine);
      expect(await filesIn(cursorCopy())).toEqual(revised);
      expect(await checkCursorCopy(engine)).toBe("synced");
      expect(await filesIn(notes)).toEqual({ "SKILL.md": "mine" });
    });

    it("updates an unmodified copy from the Library after a restart, even offline", async () => {
      await updateWhileCursorIsUnavailable(lifecycle);
      await sandbox.github.close();
      await lifecycle.recover(sandbox.launchEngine());
      expect(await filesIn(cursorCopy())).toEqual(revised);
      expect(await checkCursorCopy(sandbox.launchEngine())).toBe("synced");
    });

    it("preserves a copy modified while the Target was unavailable", async () => {
      const { engine, copy } = await updateWhileCursorIsUnavailable(lifecycle);
      await writeFile(join(copy, "notes"), "mine", "utf8");
      await lifecycle.recover(engine);
      expect(await checkCursorCopy(engine)).toBe("modified");
      expect(await filesIn(cursorCopy())).toEqual({
        ...pdfToolsFiles,
        notes: "mine",
      });
    });

    it("leaves a Missing copy for the user to restore", async () => {
      const { engine, copy } = await updateWhileCursorIsUnavailable(lifecycle);
      await removePath(copy);
      await lifecycle.recover(engine);
      expect(await checkCursorCopy(engine)).toBe("missing");
      await expect(lstat(cursorCopy())).rejects.toMatchObject({
        code: "ENOENT",
      });
    });

    it("treats a linked copy as Modified and never follows it", async () => {
      const { engine, copy } = await updateWhileCursorIsUnavailable(lifecycle);
      await removePath(copy);
      const personal = await sandbox.seedTargetFolder(
        "claude-code",
        "personal",
        pdfToolsFiles
      );
      await linkFolder(personal, copy);
      await lifecycle.recover(engine);
      expect(await checkCursorCopy(engine)).toBe("modified");
      expect((await lstat(cursorCopy())).isSymbolicLink()).toBe(true);
      expect(await filesIn(personal)).toEqual(pdfToolsFiles);
    });
  }
);

describe("applying updates", () => {
  it("keeps the Target disabled if the Library copy cannot be verified when re-enabling it", async () => {
    await updateWhileCursorIsUnavailable(lifecycles["explicitly re-enabled"]);
    await removePath(join(sandbox.dataDir, "library", "pdf-tools", "new.txt"));
    const engine = sandbox.launchEngine();
    await expect(engine.setTargetEnabled("cursor", true)).rejects.toThrow(
      /Library copy of pdf-tools/
    );
    const targets = await sandbox.launchEngine().listTargets();
    expect(targets.find((target) => target.id === "cursor")?.enabled).toBe(
      false
    );
    expect(await filesIn(cursorCopy())).toEqual(pdfToolsFiles);
  });

  it.each([
    "no longer clashing with another Skills Folder",
    "detected again",
  ] as const)(
    "keeps the Library open but leaves the copy as placed if the Library copy cannot be verified once the Target is %s",
    async (name) => {
      const lifecycle = lifecycles[name];
      const { engine } = await updateWhileCursorIsUnavailable(lifecycle);
      await removePath(
        join(sandbox.dataDir, "library", "pdf-tools", "new.txt")
      );
      await lifecycle.recover(engine);
      expect(await engine.listLibrarySkills()).toHaveLength(1);
      expect(await filesIn(cursorCopy())).toEqual(pdfToolsFiles);
    }
  );

  it.each(Object.entries(lifecycles))(
    "waits to catch up a Target %s while another Skills Folder overlaps Loadout's data folder",
    async (_, lifecycle: TargetLifecycle) => {
      const { engine } = await updateWhileCursorIsUnavailable(lifecycle);
      const claudeSkills = sandbox.skillsFolderOf("claude-code");
      await mkdir(join(sandbox.homeDir, ".claude"));
      await linkFolder(join(sandbox.dataDir, "library"), claudeSkills);
      const manifest = await readFile(join(sandbox.dataDir, "library.json"));
      await lifecycle.recover(engine);
      await engine.listTargets();
      expect(await filesIn(cursorCopy())).toEqual(pdfToolsFiles);
      expect(await readFile(join(sandbox.dataDir, "library.json"))).toEqual(
        manifest
      );
      await removePath(claudeSkills);
      await engine.listLibrarySkills();
      expect(await filesIn(cursorCopy())).toEqual(revised);
    }
  );

  it("leaves the reviewed revision unapplied if its folder disappeared in the meantime", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(
      repository,
      { "tools/SKILL.md": pdfToolsSkill },
      ["cursor"]
    );
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish(repository, {
      files: { "tools/SKILL.md": revised["SKILL.md"] },
    });
    await engine.checkForUpdates();
    sandbox.github.publish(repository, {
      files: { "moved/SKILL.md": revised["SKILL.md"] },
    });
    await expect(
      engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
    ).rejects.toThrow(/no folder/);
    expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe(
      "unavailable"
    );
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      { "SKILL.md": pdfToolsSkill }
    );
  });
  it("pauses updates when a Skills Folder links into the Library", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    await engine.checkForUpdates();
    const folder = sandbox.skillsFolderOf("cursor");
    await removePath(folder);
    await linkFolder(join(sandbox.dataDir, "library"), folder);
    await sandbox.seedTargetFolder("cursor", "pdf-tools", { local: "mine" });
    await expect(
      engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
    ).rejects.toThrow(/overlaps.*data folder/);
    expect(
      (await engine.listTargets()).find((target) => target.id === "cursor")
        ?.pause
    ).toBeDefined();
    expect(await filesIn(join(folder, "pdf-tools"))).toEqual({
      ...pdfToolsFiles,
      local: "mine",
    });
  });
  it("treats a folder link as Modified and never follows it when overwriting", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    await engine.checkForUpdates();
    const copy = sandbox.skillFolderIn("cursor", "pdf-tools");
    const linked = await sandbox.seedTargetFolder(
      "claude-code",
      "personal",
      pdfToolsFiles
    );
    await removePath(copy);
    await linkFolder(linked, copy);
    const update = { skillName: "pdf-tools", commitSha };
    expect(await engine.updateSkills([update])).toEqual({ kind: "undecided" });
    expect((await lstat(copy)).isSymbolicLink()).toBe(true);
    const version = await sandbox.modifiedVersionIn("cursor", "pdf-tools");
    await engine.updateSkills([
      {
        ...update,
        modifiedCopies: {
          answer: "replace",
          copies: [{ targetId: "cursor", version }],
        },
      },
    ]);
    expect((await lstat(copy)).isSymbolicLink()).toBe(false);
    expect(await filesIn(copy)).toEqual(revised);
    expect(await filesIn(linked)).toEqual(pdfToolsFiles);
  });

  it.each(["private", "changed name"])(
    "reports a Source that became %s during review without applying it",
    async (problem) => {
      await sandbox.enableTargets("cursor");
      await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
      const engine = sandbox.launchEngine();
      const { commitSha } = sandbox.github.publish(repository, {
        files:
          problem === "private"
            ? revised
            : { "SKILL.md": files["other/SKILL.md"] },
      });
      await engine.checkForUpdates();

      if (problem === "private") {
        sandbox.github.publish(repository, { private: true, files: revised });
      }

      await expect(
        engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
      ).rejects.toThrow(problem === "private" ? /access/ : /now declares/);
      expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe(
        "unavailable"
      );
      expect(
        (await sandbox.launchEngine().listLibrarySkills())[0]?.update?.kind
      ).toBe("unavailable");
      expect(
        await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
      ).toEqual(pdfToolsFiles);
      expect(
        await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))
      ).toEqual(pdfToolsFiles);
    }
  );
  it("leaves Modified copies alone during an automatic update, until their edits are undone or replaced", async () => {
    await sandbox.enableTargets("cursor", "claude-code", "codex");
    await sandbox.installSkill(repository, pdfToolsFiles, [
      "cursor",
      "claude-code",
      "codex",
    ]);
    const engine = sandbox.launchEngine();
    sandbox.github.publish(repository, { files: revised });
    const { cursor, claude } = await sandbox.modifyBothCopies("pdf-tools");
    await engine.setUpdateSettings({
      frequency: "daily",
      autoApplyUpdates: true,
    });
    expect(await engine.checkForUpdatesIfDue()).toMatchObject({ applied: 1 });
    expect(await filesIn(sandbox.skillFolderIn("codex", "pdf-tools"))).toEqual(
      revised
    );
    expect(await filesIn(cursor)).toEqual({ ...pdfToolsFiles, local: "mine" });
    expect(await filesIn(claude)).toEqual({
      ...pdfToolsFiles,
      local: "also mine",
    });

    await engine.restoreTargetCopy({
      skillName: "pdf-tools",
      targetId: "claude-code",
      agreedVersion: await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      ),
    });
    expect(await filesIn(claude)).toEqual(revised);
    // Without its edits, a copy catches up by itself.
    await removePath(join(cursor, "local"));
    const [skill] = await engine.listLibrarySkills();
    expect(skill?.activeTargets.map(({ copy }) => copy)).toEqual([
      "synced",
      "synced",
      "synced",
    ]);
    expect(await filesIn(cursor)).toEqual(revised);
  });
  it("reports how many of each Skill's files have arrived before saving them", async () => {
    for (const name of ["alpha", "beta"]) {
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), []);
    }

    const engine = sandbox.launchEngine();
    const requests = ["alpha", "beta"].map((name) => ({
      skillName: name,
      commitSha: sandbox.github.publish(`acme/${name}`, {
        files: { ...namedSkillFiles(name), "new.txt": "new" },
      }).commitSha,
    }));
    await engine.checkForUpdates();
    const progress: UpdateProgress[] = [];
    await engine.updateSkills(requests, (step) => progress.push(step));
    expect(progress).toEqual([
      ...[0, 1].flatMap((skillIndex) =>
        [0, 1, 2].map((downloadedFiles) => ({
          kind: "downloading",
          skillIndex,
          downloadedFiles,
          totalFiles: downloadedFiles ? 2 : undefined,
        }))
      ),
      { kind: "placing" },
    ]);
  });
  it("replaces the Library and enabled copies with the reviewed revision and records their new hashes", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    await sandbox.installSkill(repository, pdfToolsFiles, [
      "cursor",
      "claude-code",
    ]);
    const engine = sandbox.launchEngine();
    const { commitSha, treeSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    await engine.checkForUpdates();
    await engine.setTargetEnabled("cursor", false);
    sandbox.github.publish(repository, {
      files: { ...revised, later: "unreviewed" },
    });
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    const restarted = sandbox.launchEngine();
    expect(await restarted.listLibrarySkills()).toMatchObject([
      {
        description: "Updated instructions.",
        source: { commitSha, treeSha },
        activeTargets: [
          { id: "claude-code", copy: "synced" },
          { id: "cursor", copy: "not-checked" },
        ],
      },
    ]);
    expect((await engine.listLibrarySkills())[0]?.update).toBeUndefined();
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(revised);
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(revised);
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });
});
