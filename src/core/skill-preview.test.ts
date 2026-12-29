import { describe, expect, it } from "vitest";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import {
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

async function previewRepositoryWith(files: Record<string, string>) {
  sandbox.github.publish("acme/skill", { files });

  return previewOnlySkill(sandbox.launchEngine(), "acme/skill");
}

describe("previewing a Skill from a GitHub Source", () => {
  it("previews a single-skill repository from its owner/repo shorthand on its default branch", async () => {
    const { commitSha, treeSha } = sandbox.github.publish("acme/pdf-tools", {
      files: {
        "SKILL.md": pdfToolsSkill,
        "reference/forms.md": "# Filling in forms",
      },
    });

    const preview = await sandbox
      .launchEngine()
      .previewSource("acme/pdf-tools");

    expect(preview).toEqual({
      repository: "acme/pdf-tools",
      url: "https://github.com/acme/pdf-tools",
      path: "",
      branch: "main",
      skills: [
        {
          name: "pdf-tools",
          description: "Fill in and merge PDF forms.",
          files: ["SKILL.md", "reference/forms.md"],
          scriptFiles: [],
          source: {
            repository: "acme/pdf-tools",
            url: "https://github.com/acme/pdf-tools",
            path: "",
            branch: "main",
            commitSha,
            treeSha,
          },
          libraryStatus: { kind: "not-in-library" },
        },
      ],
      rejectedFolders: [],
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

    const preview = await sandbox.launchEngine().previewSource(input);

    expect(preview.repository).toBe("acme/pdf-tools");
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
      await expect(sandbox.launchEngine().previewSource(input)).rejects.toThrow(
        "Enter a GitHub repository link, such as https://github.com/owner/repo, or its owner/repo shorthand."
      );
    }
  );

  it("explains when there is no public GitHub repository at that address", async () => {
    await expect(
      sandbox.launchEngine().previewSource("acme/missing")
    ).rejects.toThrow("There's no public GitHub repository at acme/missing.");
  });

  it("explains when GitHub can't be reached", async () => {
    const engine = sandbox.launchEngine();
    await sandbox.github.close();

    await expect(engine.previewSource("acme/pdf-tools")).rejects.toThrow(
      "GitHub couldn't be reached. Check your internet connection and try again."
    );
  });

  it("explains when GitHub's rate limit has been reached", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    sandbox.github.simulateRateLimit();

    await expect(
      sandbox.launchEngine().previewSource("acme/pdf-tools")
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
      sandbox.launchEngine().previewSource("acme/huge-repo")
    ).rejects.toThrow(
      "There are too many files in acme/huge-repo for Loadout to search for Skills. Link to the folder of the Skill you want instead."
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
      message: "There's no SKILL.md file in acme/skill.",
    },
    {
      problem: "the entry point is not named exactly SKILL.md",
      files: { "skill.md": skillMarkdown("name: notes\ndescription: Notes.") },
      message: "There's no SKILL.md file in acme/skill.",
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
