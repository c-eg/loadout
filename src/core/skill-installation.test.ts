import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import type { BuiltInTargetId } from "./api";
import { useCoreSandbox, type SandboxTargetId } from "./testing/core-sandbox";
import {
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

const skillsFolderOf = (targetId: SandboxTargetId) =>
  sandbox.skillsFolderOf(targetId);

async function launchEngineWithEnabledTargets(...targetIds: SandboxTargetId[]) {
  await sandbox.enableTargets(...targetIds);
  return sandbox.launchEngine();
}

async function filesIn(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries.filter((entry) => entry.isFile());
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => {
        const path = join(file.parentPath, file.name);
        return [
          relative(folder, path).split(sep).join("/"),
          await readFile(path, "utf8"),
        ];
      })
    )
  );
}

async function previewRepositoryWith(files: Record<string, string>) {
  sandbox.github.publish("acme/skill", { files });
  return sandbox.launchEngine().previewSkill("acme/skill");
}

describe("previewing a Skill from a GitHub Source", () => {
  it("previews a single-skill repository from its owner/repo shorthand, pinned to the latest commit on its default branch", async () => {
    const { commitSha, treeSha } = sandbox.github.publish("acme/pdf-tools", {
      files: {
        "SKILL.md": pdfToolsSkill,
        "reference/forms.md": "# Filling in forms",
      },
    });

    const preview = await sandbox.launchEngine().previewSkill("acme/pdf-tools");

    expect(preview).toEqual({
      name: "pdf-tools",
      description: "Fill in and merge PDF forms.",
      files: ["SKILL.md", "reference/forms.md"],
      scriptFiles: [],
      source: {
        repository: "acme/pdf-tools",
        url: "https://github.com/acme/pdf-tools",
        branch: "main",
        commitSha,
        treeSha,
      },
    });
  });

  it.each([
    "https://github.com/acme/pdf-tools",
    "https://github.com/acme/pdf-tools/",
    "https://github.com/acme/pdf-tools.git",
    "https://github.com/acme/pdf-tools?tab=readme-ov-file",
    "http://www.github.com/acme/pdf-tools",
    "github.com/acme/pdf-tools",
    "  https://github.com/Acme/PDF-Tools  ",
  ])("recognises %j as the acme/pdf-tools repository", async (input) => {
    sandbox.github.publish("acme/pdf-tools", {
      files: { "SKILL.md": pdfToolsSkill },
    });

    const preview = await sandbox.launchEngine().previewSkill(input);

    expect(preview.source.repository).toBe("acme/pdf-tools");
  });

  it.each([
    "",
    "pdf-tools",
    "https://gitlab.com/acme/pdf-tools",
    "https://github.com/acme",
    "acme/pdf-tools/extra",
    "../../etc/passwd",
  ])(
    "explains how to enter a GitHub repository when given %j",
    async (input) => {
      await expect(sandbox.launchEngine().previewSkill(input)).rejects.toThrow(
        "Enter a GitHub repository link, such as https://github.com/owner/repo, or its owner/repo shorthand."
      );
    }
  );

  it("explains when there is no public GitHub repository at that address", async () => {
    await expect(
      sandbox.launchEngine().previewSkill("acme/missing")
    ).rejects.toThrow("There's no public GitHub repository at acme/missing.");
  });

  it("explains when GitHub can't be reached", async () => {
    const engine = sandbox.launchEngine();
    await sandbox.github.close();

    await expect(engine.previewSkill("acme/pdf-tools")).rejects.toThrow(
      "GitHub couldn't be reached. Check your internet connection and try again."
    );
  });

  it("explains when GitHub's rate limit has been reached", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    sandbox.github.simulateRateLimit();

    await expect(
      sandbox.launchEngine().previewSkill("acme/pdf-tools")
    ).rejects.toThrow(
      "GitHub's rate limit has been reached. Wait a while and try again."
    );
  });

  it("refuses a repository whose file tree GitHub had to truncate", async () => {
    sandbox.github.publish("acme/huge-repo", {
      files: pdfToolsFiles,
      truncated: true,
    });

    await expect(
      sandbox.launchEngine().previewSkill("acme/huge-repo")
    ).rejects.toThrow(
      "acme/huge-repo has too many files for loadout to fetch as a single Skill."
    );
  });
});

describe("validating SKILL.md", () => {
  it("accepts tool-specific frontmatter fields alongside the required name and description", async () => {
    const preview = await previewRepositoryWith({
      "SKILL.md": skillMarkdown(
        [
          "name: release-notes",
          "description: >",
          "  Drafts release notes from merged pull requests.",
          "  Use when preparing a release.",
          "license: MIT",
          "allowed-tools: Bash(git:*) Read",
          "argument-hint: <version>",
          "disable-model-invocation: true",
          "metadata:",
          "  author: acme",
          "hooks:",
          "  PreToolUse:",
          "    - matcher: Bash",
        ].join("\n")
      ),
    });

    expect(preview).toMatchObject({
      name: "release-notes",
      description:
        "Drafts release notes from merged pull requests. Use when preparing a release.",
    });
  });

  it.each<{ problem: string; files: Record<string, string>; message: string }>([
    {
      problem: "there is no SKILL.md",
      files: { "README.md": "# Not a Skill" },
      message: "There's no SKILL.md file at the top level of this Source.",
    },
    {
      problem: "the entry point is not named exactly SKILL.md",
      files: { "skill.md": skillMarkdown("name: notes\ndescription: Notes.") },
      message: "There's no SKILL.md file at the top level of this Source.",
    },
    {
      problem: "SKILL.md has no frontmatter",
      files: { "SKILL.md": "# Notes\n\nJust instructions." },
      message:
        "SKILL.md must start with YAML frontmatter between two --- lines.",
    },
    {
      problem: "the frontmatter is never closed",
      files: { "SKILL.md": "---\nname: notes\ndescription: Notes.\n" },
      message:
        "SKILL.md must start with YAML frontmatter between two --- lines.",
    },
    {
      problem: "the frontmatter is not valid YAML",
      files: {
        "SKILL.md": skillMarkdown(
          "name: notes\ndescription: Takes notes. Use when: meeting"
        ),
      },
      message: "SKILL.md frontmatter isn't valid YAML (see line 3).",
    },
    {
      problem: "the name is missing",
      files: { "SKILL.md": skillMarkdown("description: Takes notes.") },
      message: "SKILL.md frontmatter needs a name.",
    },
    {
      problem: "the description is missing",
      files: { "SKILL.md": skillMarkdown("name: notes") },
      message: "SKILL.md frontmatter needs a description.",
    },
    {
      problem: "the description is blank",
      files: { "SKILL.md": skillMarkdown('name: notes\ndescription: "  "') },
      message: "SKILL.md frontmatter needs a description.",
    },
    {
      problem: "the description is longer than 1,024 characters",
      files: {
        "SKILL.md": skillMarkdown(
          `name: notes\ndescription: ${"a".repeat(1025)}`
        ),
      },
      message:
        "SKILL.md frontmatter description must be 1,024 characters or fewer.",
    },
  ])("rejects a Skill when $problem", async ({ files, message }) => {
    await expect(previewRepositoryWith(files)).rejects.toThrow(message);
  });

  it.each([
    "Notes",
    "meeting notes",
    "-notes",
    "notes-",
    "meeting--notes",
    "../notes",
    "a".repeat(65),
  ])("rejects the invalid Skill name %j", async (name) => {
    await expect(
      previewRepositoryWith({
        "SKILL.md": skillMarkdown(
          `name: ${JSON.stringify(name)}\ndescription: Takes notes.`
        ),
      })
    ).rejects.toThrow(
      `The Skill name ${JSON.stringify(name)} in SKILL.md can only use lowercase letters, numbers, and single hyphens between them (up to 64 characters).`
    );
  });

  it.each([".sh", ".ps1", ".bat", ".cmd", ".py", ".js", ".ts", ".rb"])(
    "flags a %s file as a script the user should know about",
    async (extension) => {
      const preview = await previewRepositoryWith({
        "SKILL.md": pdfToolsSkill,
        [`tools/convert${extension}`]: "echo convert",
        "reference/guide.md": "# Guide",
      });

      expect(preview.scriptFiles).toEqual([`tools/convert${extension}`]);
    }
  );

  it("flags everything inside a scripts folder and script extensions in any letter case", async () => {
    const preview = await previewRepositoryWith({
      "SKILL.md": pdfToolsSkill,
      "scripts/README.md": "# How the scripts work",
      "scripts/fill-form": "#!/usr/bin/env node",
      "tools/Setup.PS1": "Write-Host setup",
      "assets/logo.png": "png",
      "reference/scripting.md": "# Scripting notes",
    });

    expect(preview.scriptFiles).toEqual([
      "scripts/README.md",
      "scripts/fill-form",
      "tools/Setup.PS1",
    ]);
  });

  it.each(["con", "prn", "aux", "nul", "com1", "lpt9"])(
    "rejects the Windows reserved Skill name %j",
    async (name) => {
      await expect(
        previewRepositoryWith({
          "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Takes notes.`),
        })
      ).rejects.toThrow(
        `The Skill name ${JSON.stringify(name)} in SKILL.md is reserved by Windows and can't be used as a folder name.`
      );
    }
  );

  it("rejects a Skill name that YAML reads as a number", async () => {
    await expect(
      previewRepositoryWith({
        "SKILL.md": skillMarkdown("name: 42\ndescription: Takes notes."),
      })
    ).rejects.toThrow(
      "The Skill name 42 in SKILL.md can only use lowercase letters, numbers, and single hyphens between them (up to 64 characters)."
    );
  });
});

describe("installing a Skill", () => {
  it("saves one canonical copy in the Library and places a real folder one level deep in every selected Target", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets(
      "claude-code",
      "cursor"
    );
    const preview = await engine.previewSkill("acme/pdf-tools");

    const installed = await engine.installSkill({
      source: preview.source,
      targetIds: ["claude-code", "cursor"],
    });

    expect(installed).toEqual({
      name: "pdf-tools",
      description: "Fill in and merge PDF forms.",
      source: preview.source,
      activeTargets: [
        { id: "claude-code", name: "Claude Code" },
        { id: "cursor", name: "Cursor" },
      ],
    });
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

  it("lists installed Skills in the Library after loadout restarts", async () => {
    const { commitSha, treeSha } = sandbox.github.publish("acme/pdf-tools", {
      files: pdfToolsFiles,
    });
    const engine = await launchEngineWithEnabledTargets("claude-code");
    const preview = await engine.previewSkill("acme/pdf-tools");
    await engine.installSkill({
      source: preview.source,
      targetIds: ["claude-code"],
    });

    const restarted = sandbox.launchEngine();

    expect(await restarted.listLibrarySkills()).toEqual([
      {
        name: "pdf-tools",
        description: "Fill in and merge PDF forms.",
        source: {
          repository: "acme/pdf-tools",
          url: "https://github.com/acme/pdf-tools",
          branch: "main",
          commitSha,
          treeSha,
        },
        activeTargets: [{ id: "claude-code", name: "Claude Code" }],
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
    const preview = await engine.previewSkill("acme/pdf-tools");

    await engine.installSkill({
      source: preview.source,
      targetIds: ["claude-code", "cursor"],
    });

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
    const preview = await engine.previewSkill("acme/pdf-tools");

    await engine.installSkill({ source: preview.source, targetIds: [] });

    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [] },
    ]);
  });

  it("refuses to place a Skill into a detected Target the user has not enabled", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets("claude-code");
    await sandbox.installAiTool("cursor");
    const preview = await engine.previewSkill("acme/pdf-tools");

    await expect(
      engine.installSkill({
        source: preview.source,
        targetIds: ["claude-code", "cursor"],
      })
    ).rejects.toThrow("Cursor isn't enabled, so it can't receive Skills.");
    expect(await engine.listLibrarySkills()).toEqual([]);
    await expect(readdir(skillsFolderOf("claude-code"))).rejects.toThrow(
      "ENOENT"
    );
  });

  it("refuses to write a Skill into a previously enabled Target while it is paused by a Skills Folder clash", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    await sandbox.enableTargets("claude-code");
    const clashingEngine = sandbox.launchEngine({
      ...sandbox.localHost(),
      env: { OPENCODE_CONFIG_DIR: join(sandbox.homeDir, ".claude") },
    });
    const preview = await clashingEngine.previewSkill("acme/pdf-tools");

    await expect(
      clashingEngine.installSkill({
        source: preview.source,
        targetIds: ["claude-code"],
      })
    ).rejects.toThrow("Claude Code and OpenCode both use");
    expect(await clashingEngine.listLibrarySkills()).toEqual([]);
    await expect(readdir(skillsFolderOf("claude-code"))).rejects.toThrow(
      "ENOENT"
    );
  });

  it("refuses to place a Skill into a Target loadout does not know about", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const preview = await engine.previewSkill("acme/pdf-tools");

    await expect(
      engine.installSkill({
        source: preview.source,
        targetIds: ["not-a-tool" as BuiltInTargetId],
      })
    ).rejects.toThrow("Unknown Target: not-a-tool");
  });

  it("never overwrites a folder with the same name that is already in a Target", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets(
      "claude-code",
      "cursor"
    );
    const existingSkill = await sandbox.seedTargetFolder(
      "cursor",
      "pdf-tools",
      { "SKILL.md": "my own version" }
    );
    const preview = await engine.previewSkill("acme/pdf-tools");

    await expect(
      engine.installSkill({
        source: preview.source,
        targetIds: ["claude-code", "cursor"],
      })
    ).rejects.toThrow(
      "Cursor already has a folder named pdf-tools in its Skills Folder, and loadout won't overwrite it. Deselect Cursor or move that folder, then try again."
    );
    expect(await filesIn(existingSkill)).toEqual({
      "SKILL.md": "my own version",
    });
    expect(await engine.listLibrarySkills()).toEqual([]);
    await expect(readdir(skillsFolderOf("claude-code"))).rejects.toThrow(
      "ENOENT"
    );
  });

  it("refuses to install a second Skill with a name already in the Library", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    sandbox.github.publish("someone-else/pdf-tools", {
      files: {
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: A different PDF Skill."
        ),
      },
    });
    const engine = sandbox.launchEngine();
    const original = await engine.previewSkill("acme/pdf-tools");
    await engine.installSkill({ source: original.source, targetIds: [] });
    const sameName = await engine.previewSkill("someone-else/pdf-tools");

    await expect(
      engine.installSkill({ source: sameName.source, targetIds: [] })
    ).rejects.toThrow("A Skill named pdf-tools is already in your Library.");
    expect(await engine.listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", source: { repository: "acme/pdf-tools" } },
    ]);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("installs exactly the version that was previewed, even if the Source has changed since", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const engine = await launchEngineWithEnabledTargets("claude-code");
    const preview = await engine.previewSkill("acme/pdf-tools");
    sandbox.github.publish("acme/pdf-tools", {
      files: {
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Now also signs PDFs."
        ),
        "scripts/sign.py": "print('signing')",
      },
    });

    const installed = await engine.installSkill({
      source: preview.source,
      targetIds: ["claude-code"],
    });

    expect(installed.description).toBe("Fill in and merge PDF forms.");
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
      const preview = await engine.previewSkill("acme/pdf-tools");

      await engine.installSkill({
        source: preview.source,
        targetIds: ["claude-code"],
      });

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
    const preview = await engine.previewSkill("acme/pdf-tools");

    const installed = await engine.installSkill({
      source: preview.source,
      targetIds: ["claude-code", "claude-code"],
    });

    expect(installed.activeTargets).toEqual([
      { id: "claude-code", name: "Claude Code" },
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
      sandbox.launchEngine().previewSkill("acme/pdf-tools")
    ).rejects.toThrow(
      "This Source contains a symbolic link (reference/link.md), which loadout doesn't support."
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

    await expect(engine.previewSkill("acme/pdf-tools")).rejects.toThrow(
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
    const preview = await engine.previewSkill("acme/pdf-tools");

    await expect(
      engine.installSkill({
        source: preview.source,
        targetIds: ["claude-code", "cursor"],
      })
    ).rejects.toThrow(/EEXIST|ENOTDIR/);
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await readdir(skillsFolderOf("claude-code"))).toEqual([]);
    expect(await readdir(join(sandbox.dataDir, "library"))).toEqual([]);
  });
});
