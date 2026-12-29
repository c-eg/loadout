import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { BuiltInTargetId } from "./api";
import {
  previewOnlySkill,
  useCoreSandbox,
  type SandboxTargetId,
} from "./testing/core-sandbox";
import { filesIn } from "./testing/folder-files";
import { pdfToolsFiles, skillMarkdown } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

function skillsFolderOf(targetId: SandboxTargetId) {
  return sandbox.skillsFolderOf(targetId);
}

async function launchEngineWithEnabledTargets(...targetIds: SandboxTargetId[]) {
  await sandbox.enableTargets(...targetIds);

  return sandbox.launchEngine();
}

describe("installing a Skill", () => {
  it("saves one canonical copy in the Library and places a real folder one level deep in every selected Target", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets(
      "claude-code",
      "cursor"
    );
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");

    const installed = await engine.installSkills([
      { source: preview.source, targetIds: ["claude-code", "cursor"] },
    ]);

    expect(installed).toEqual([
      {
        name: "pdf-tools",
        description: "Fill in and merge PDF forms.",
        source: preview.source,
        activeTargets: [
          { id: "claude-code", name: "Claude Code", copy: "synced" },
          { id: "cursor", name: "Cursor", copy: "synced" },
        ],
      },
    ]);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);

    for (const skillsFolder of [
      skillsFolderOf("claude-code"),
      skillsFolderOf("cursor"),
    ]) {
      const placedSkill = join(skillsFolder, "pdf-tools");
      expect(await readdir(skillsFolder)).toEqual(["pdf-tools"]);
      expect((await lstat(placedSkill)).isDirectory()).toBe(true);
      expect(await filesIn(placedSkill)).toEqual(pdfToolsFiles);
    }
  });

  it("lists Managed Skills in the Library after Loadout restarts", async () => {
    const { commitSha, treeSha } = sandbox.github.publish("acme/pdf-tools", {
      files: pdfToolsFiles,
    });
    const engine = await launchEngineWithEnabledTargets("claude-code");
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");
    await engine.installSkills([
      { source: preview.source, targetIds: ["claude-code"] },
    ]);

    const restarted = sandbox.launchEngine();

    expect(await restarted.listLibrarySkills()).toEqual([
      {
        name: "pdf-tools",
        description: "Fill in and merge PDF forms.",
        source: {
          repository: "acme/pdf-tools",
          url: "https://github.com/acme/pdf-tools",
          path: "",
          branch: "main",
          commitSha,
          treeSha,
        },
        activeTargets: [
          { id: "claude-code", name: "Claude Code", copy: "synced" },
        ],
      },
    ]);
  });

  it("saves a portable Library manifest recording Source metadata, commit/tree identifiers, and content hashes", async () => {
    const { commitSha, treeSha } = sandbox.github.publish("acme/pdf-tools", {
      files: pdfToolsFiles,
    });
    const engine = await launchEngineWithEnabledTargets(
      "claude-code",
      "cursor"
    );
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");

    await engine.installSkills([
      { source: preview.source, targetIds: ["claude-code", "cursor"] },
    ]);

    const rawManifest = await readFile(
      join(sandbox.dataDir, "library.json"),
      "utf8"
    );
    expect(rawManifest).not.toContain(sandbox.rootDir);
    expect(rawManifest).not.toContain(sandbox.homeDir);
    expect(rawManifest).not.toContain(sandbox.dataDir);
    const manifest = JSON.parse(rawManifest) as {
      skills: Record<
        string,
        {
          description: string;
          source: Record<string, string>;
          contentHash: string;
          targets: Record<string, { contentHash: string }>;
        }
      >;
    };
    const record = manifest.skills["pdf-tools"];
    expect(record).toMatchObject({
      description: "Fill in and merge PDF forms.",
      source: {
        repository: "acme/pdf-tools",
        url: "https://github.com/acme/pdf-tools",
        path: "",
        branch: "main",
        commitSha,
        treeSha,
      },
    });
    expect(record?.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(record?.targets["claude-code"]?.contentHash).toBe(
      record?.contentHash
    );
    expect(record?.targets.cursor?.contentHash).toBe(record?.contentHash);
  });

  it("starts with an empty Library", async () => {
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([]);
  });

  it("parks the Skill in the Library when no Target is selected", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");

    await engine.installSkills([{ source: preview.source, targetIds: [] }]);

    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [] },
    ]);
  });

  it("refuses to place a Skill into a detected Target the user has not enabled", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets("claude-code");
    await sandbox.installAiTool("cursor");
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");

    await expect(
      engine.installSkills([
        { source: preview.source, targetIds: ["claude-code", "cursor"] },
      ])
    ).rejects.toThrow("Loadout isn't managing Skills for Cursor.");
    expect(await engine.listLibrarySkills()).toEqual([]);
    await expect(readdir(skillsFolderOf("claude-code"))).rejects.toThrow(
      "ENOENT"
    );
  });

  it("refuses to write a Skill into a previously enabled Target while it is paused by a Skills Folder clash", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    await sandbox.enableTargets("claude-code");
    const clashingEngine = sandbox.launchEngineWithOpenCodeClash("claude-code");
    const preview = await previewOnlySkill(clashingEngine, "acme/pdf-tools");

    await expect(
      clashingEngine.installSkills([
        { source: preview.source, targetIds: ["claude-code"] },
      ])
    ).rejects.toThrow("Claude Code and OpenCode both use");
    expect(await clashingEngine.listLibrarySkills()).toEqual([]);
    await expect(readdir(skillsFolderOf("claude-code"))).rejects.toThrow(
      "ENOENT"
    );
  });

  it("refuses to place a Skill into a Target Loadout does not know about", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");

    await expect(
      engine.installSkills([
        {
          source: preview.source,
          targetIds: ["not-a-tool" as BuiltInTargetId],
        },
      ])
    ).rejects.toThrow("Unknown AI tool: not-a-tool");
  });

  it("installs exactly the version that was previewed, even if the Source has changed since", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets("claude-code");
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");
    sandbox.github.publish("acme/pdf-tools", {
      files: {
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Now also signs PDFs."
        ),
        "scripts/sign.py": "print('signing')",
      },
    });

    const [installed] = await engine.installSkills([
      { source: preview.source, targetIds: ["claude-code"] },
    ]);

    expect(installed?.description).toBe("Fill in and merge PDF forms.");
    expect(
      await filesIn(join(skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it.skipIf(process.platform === "win32")(
    "keeps scripts executable on macOS and Linux",
    async () => {
      sandbox.github.publish("acme/pdf-tools", {
        files: {
          ...pdfToolsFiles,
          "scripts/fill.sh": {
            content: "#!/bin/sh\necho fill",
            executable: true,
          },
        },
      });
      const engine = await launchEngineWithEnabledTargets("claude-code");
      const preview = await previewOnlySkill(engine, "acme/pdf-tools");

      await engine.installSkills([
        { source: preview.source, targetIds: ["claude-code"] },
      ]);

      const placedSkill = join(skillsFolderOf("claude-code"), "pdf-tools");
      const userExecuteBit = 0o100;
      expect(
        (await lstat(join(placedSkill, "scripts", "fill.sh"))).mode &
          userExecuteBit
      ).toBe(userExecuteBit);
      expect(
        (await lstat(join(placedSkill, "SKILL.md"))).mode & userExecuteBit
      ).toBe(0);
    }
  );

  it("ignores duplicate Target selections when installing", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets("claude-code");
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");

    const [installed] = await engine.installSkills([
      { source: preview.source, targetIds: ["claude-code", "claude-code"] },
    ]);

    expect(installed?.activeTargets).toEqual([
      { id: "claude-code", name: "Claude Code", copy: "synced" },
    ]);
    expect(
      await filesIn(join(skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("refuses a Source containing symbolic links", async () => {
    sandbox.github.publish("acme/pdf-tools", {
      files: {
        ...pdfToolsFiles,
        "reference/link.md": { content: "../other.md", symlink: true },
      },
    });

    await expect(
      sandbox.launchEngine().previewSource("acme/pdf-tools")
    ).rejects.toThrow(
      "This Skill contains a symbolic link (reference/link.md), which Loadout doesn't support."
    );
  });

  it("refuses a Skill containing file paths that escape the Skill folder", async () => {
    sandbox.github.publish("acme/pdf-tools", {
      files: {
        ...pdfToolsFiles,
        "../escaped.txt": "should never be written",
      },
    });
    const engine = await launchEngineWithEnabledTargets("claude-code");

    await expect(engine.previewSource("acme/pdf-tools")).rejects.toThrow(
      "unsafe file path"
    );
  });

  it("leaves nothing behind when one of the selected Targets can't receive the Skill", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets(
      "claude-code",
      "cursor"
    );
    await writeFile(skillsFolderOf("cursor"), "not a folder", "utf8");
    const preview = await previewOnlySkill(engine, "acme/pdf-tools");

    await expect(
      engine.installSkills([
        { source: preview.source, targetIds: ["claude-code", "cursor"] },
      ])
    ).rejects.toThrow(/EEXIST|ENOTDIR/);
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await readdir(skillsFolderOf("claude-code"))).toEqual([]);
    expect(await readdir(join(sandbox.dataDir, "library"))).toEqual([]);
  });
});
