import {
  chmod,
  open,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { resetFsMocks } from "./testing/fs-mocks";
import { filesIn } from "./testing/folder-files";
import { namedSkillFiles, pdfToolsFiles } from "./testing/skill-fixtures";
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
const { claudeFolder, libraryFolder, installCopies } = modifiedCopies(sandbox);

function script() {
  return join(claudeFolder(), "scripts", "fill.sh");
}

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

      const seen = await sandbox.modifiedVersionIn("claude-code", "pdf-tools");
      await chmod(join(claudeFolder(), "SKILL.md"), 0o755);
      expect(
        await engine.restoreTargetCopy({ ...claudeCopy, agreedVersion: seen })
      ).toMatchObject({ kind: "modified-copy" });
      await engine.restoreTargetCopy({
        ...claudeCopy,
        agreedVersion: await sandbox.modifiedVersionIn(
          "claude-code",
          "pdf-tools"
        ),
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

      for (const tool of away) {
        await tool.restore();
      }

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
      await sandbox.seedTargetFolder("claude-code", "pdf-tools", localChange);
      const agreedVersion = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
      await chmod(join(libraryFolder(), "SKILL.md"), 0o755);
      await expect(
        engine.restoreTargetCopy({ ...claudeCopy, agreedVersion })
      ).rejects.toThrow("The Library copy of pdf-tools changed outside");
      expect(await filesIn(claudeFolder())).toMatchObject(localChange);
    });

    it("is noticed in the files that are copied, even if it is undone by then", async () => {
      const engine = await installScript();
      await sandbox.seedTargetFolder("claude-code", "pdf-tools", localChange);
      const agreedVersion = await sandbox.modifiedVersionIn(
        "claude-code",
        "pdf-tools"
      );
      const inLibrary = join(libraryFolder(), "SKILL.md");
      await chmod(inLibrary, 0o755);
      const { open: openFile } = await realFs();
      vi.mocked(open).mockImplementation(async (path, ...rest) => {
        // Loadout has read what it will copy, and looks at the folder now.
        if (path === inLibrary) {
          await chmod(inLibrary, 0o644);
        }

        return openFile(path, ...rest);
      });
      await expect(
        engine.restoreTargetCopy({ ...claudeCopy, agreedVersion })
      ).rejects.toThrow("The Library copy of pdf-tools changed outside");
      expect(await filesIn(claudeFolder())).toMatchObject(localChange);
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
        await installCopies();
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
