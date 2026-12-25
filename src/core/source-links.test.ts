import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SourcePreview } from "./api";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn } from "./testing/folder-files";
import {
  pdfToolsSkill,
  skillMarkdown,
  acmeSkillsFiles,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

function skillNamesIn(preview: SourcePreview): string[] {
  return preview.skills.map((skill) => skill.name);
}

describe("scoping discovery to a linked folder", () => {
  it("previews only the Skill in a linked Skill folder", async () => {
    const commit = sandbox.github.publish("acme/skills", {
      files: acmeSkillsFiles,
    });

    const preview = await sandbox
      .launchEngine()
      .previewSource(
        "https://github.com/acme/skills/tree/main/skills/pdf-tools"
      );

    expect(preview).toMatchObject({
      repository: "acme/skills",
      path: "skills/pdf-tools",
      branch: "main",
      rejectedFolders: [],
    });
    expect(preview.skills).toMatchObject([
      {
        name: "pdf-tools",
        files: ["SKILL.md", "reference/forms.md"],
        source: {
          path: "skills/pdf-tools",
          treeSha: commit.treeShaOf("skills/pdf-tools"),
        },
      },
    ]);
  });

  it("finds only the Skills inside a linked folder that holds several", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        ...acmeSkillsFiles,
        "experimental/drafts/SKILL.md": skillMarkdown(
          "name: drafts\ndescription: Drafts things."
        ),
      },
    });

    const preview = await sandbox
      .launchEngine()
      .previewSource("github.com/acme/skills/tree/main/skills/");

    expect(skillNamesIn(preview)).toEqual(["pdf-tools", "release-notes"]);
  });

  it("accepts a link to a Skill's SKILL.md file", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });

    const skill = await previewOnlySkill(
      sandbox.launchEngine(),
      "https://github.com/acme/skills/blob/main/skills/release-notes/SKILL.md"
    );

    expect(skill).toMatchObject({
      name: "release-notes",
      source: { path: "skills/release-notes" },
    });
  });

  it.each(["", "skills/"])(
    "requires an exact entry point for a blob link at %s",
    async (folder) => {
      sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
      await expect(
        sandbox
          .launchEngine()
          .previewSource(
            `https://github.com/acme/skills/blob/main/${folder}SKILL.md`
          )
      ).rejects.toThrow("There's no SKILL.md file");
    }
  );

  it("reports only the requested invalid entry point for a blob link", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        "skills/SKILL.md": skillMarkdown("name: broken"),
        ...acmeSkillsFiles,
      },
    });
    await expect(
      sandbox
        .launchEngine()
        .previewSource(
          "https://github.com/acme/skills/blob/main/skills/SKILL.md"
        )
    ).rejects.toThrow("needs a description");
  });

  it("installs a Skill from a linked folder with only that folder's files", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    await sandbox.enableTargets("claude-code");
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(
      engine,
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );

    await engine.installSkills([{ source, targetIds: ["claude-code"] }]);

    expect(
      await filesIn(join(sandbox.skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual({
      "SKILL.md": pdfToolsSkill,
      "reference/forms.md": "# Filling in forms",
    });
  });

  it("explains when the linked folder doesn't exist", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });

    await expect(
      sandbox
        .launchEngine()
        .previewSource(
          "https://github.com/acme/skills/tree/main/skills/missing"
        )
    ).rejects.toThrow("There's no folder at skills/missing in acme/skills.");
  });

  it("explains when the linked folder holds no SKILL.md", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });

    await expect(
      sandbox
        .launchEngine()
        .previewSource("https://github.com/acme/skills/tree/main/docs")
    ).rejects.toThrow(
      "There's no SKILL.md file in the docs folder of acme/skills."
    );
  });

  it.each([
    "https://github.com/acme/skills/issues",
    "https://github.com/acme/skills/tree",
    "https://github.com/acme/skills/blob/main/skills/pdf-tools/README.md",
    "acme/skills/tree/main/skills/pdf-tools",
  ])("explains how to enter a GitHub link when given %j", async (input) => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });

    await expect(sandbox.launchEngine().previewSource(input)).rejects.toThrow(
      "Enter a GitHub repository link, such as https://github.com/owner/repo, or its owner/repo shorthand."
    );
  });
});

describe("default-branch-only links", () => {
  it.each([
    "tree/release/2.0/skills/release-notes",
    "tree/release%2F2.0/skills/release-notes",
    "blob/release/2.0/skills/release-notes/SKILL.md",
    "blob/release%2F2.0/skills/release-notes/SKILL.md",
  ])("accepts slashes in the default branch for %s", async (link) => {
    const release = sandbox.github.publish("acme/skills", {
      defaultBranch: "release/2.0",
      files: acmeSkillsFiles,
    });

    const preview = await sandbox
      .launchEngine()
      .previewSource(`https://github.com/acme/skills/${link}`);

    expect(preview).toMatchObject({
      path: "skills/release-notes",
      branch: "release/2.0",
    });
    expect(preview.skills).toMatchObject([
      { name: "release-notes", source: { commitSha: release.commitSha } },
    ]);
  });

  it("accepts a link to a root SKILL.md file on the default branch", async () => {
    sandbox.github.publish("acme/pdf-tools", {
      files: { "SKILL.md": pdfToolsSkill },
    });

    const skill = await previewOnlySkill(
      sandbox.launchEngine(),
      "https://github.com/acme/pdf-tools/blob/main/SKILL.md"
    );

    expect(skill).toMatchObject({
      name: "pdf-tools",
      source: { path: "", branch: "main" },
    });
  });

  it("records the default branch and folder path in the Library manifest", async () => {
    const commit = sandbox.github.publish("acme/skills", {
      files: acmeSkillsFiles,
    });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(
      engine,
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );

    await engine.installSkills([{ source, targetIds: [] }]);

    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        source: {
          path: "skills/pdf-tools",
          branch: "main",
          commitSha: commit.commitSha,
        },
      },
    ]);
    const manifest = JSON.parse(
      await readFile(join(sandbox.dataDir, "library.json"), "utf8")
    ) as { skills: Record<string, { source: Record<string, unknown> }> };
    expect(manifest.skills["pdf-tools"]?.source).toEqual({
      repository: "acme/skills",
      url: "https://github.com/acme/skills",
      path: "skills/pdf-tools",
      branch: "main",
      commitSha: commit.commitSha,
      treeSha: commit.treeShaOf("skills/pdf-tools"),
    });
  });

  it.each([
    "https://github.com/acme/skills/tree/next",
    "https://github.com/acme/skills/tree/next/skills/pdf-tools",
    "https://github.com/acme/skills/tree/main-2/skills/pdf-tools",
    "https://github.com/acme/skills/tree/v1.0/skills/pdf-tools",
    "https://github.com/acme/skills/blob/next/skills/pdf-tools/SKILL.md",
  ])(
    "explains that only the default branch is supported when given %j",
    async (link) => {
      sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
      sandbox.github.publish("acme/skills", {
        branch: "next",
        files: acmeSkillsFiles,
      });

      await expect(sandbox.launchEngine().previewSource(link)).rejects.toThrow(
        "Loadout only installs Skills from acme/skills's default branch (main). Paste a link to the repository or a folder on main instead."
      );
    }
  );

  it.each([
    [
      "a commit link",
      "https://github.com/acme/pdf-tools/commit/abcdef1234567",
      "commit",
    ],
    [
      "a release tag link",
      "https://github.com/acme/pdf-tools/releases/tag/v1.0",
      "tag",
    ],
  ])(
    "explains that only the default branch is supported when given %s",
    async (_kind, link, refKind) => {
      const engine = sandbox.launchEngine();
      sandbox.github.publish("acme/pdf-tools", {
        files: { "SKILL.md": pdfToolsSkill },
        defaultBranch: "trunk",
      });
      await expect(engine.previewSource(link)).rejects.toThrow(
        `default branch (trunk), not from a specific ${refKind}`
      );
      sandbox.github.simulateRateLimit();
      await expect(sandbox.launchEngine().previewSource(link)).rejects.toThrow(
        `Loadout only installs Skills from a repository's default branch, not from a specific ${refKind}. Paste a link to the repository or a folder on its default branch instead.`
      );
    }
  );
});
