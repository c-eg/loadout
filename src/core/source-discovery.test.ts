import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SourcePreview } from "./api";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn } from "./testing/folder-files";
import { pdfToolsSkill, skillMarkdown } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

const releaseNotesSkill = skillMarkdown(
  "name: release-notes\ndescription: Drafts release notes from merged pull requests."
);

const acmeSkillsFiles = {
  "README.md": "# Acme Skills",
  "docs/guide.md": "# Guide",
  "skills/pdf-tools/SKILL.md": pdfToolsSkill,
  "skills/pdf-tools/reference/forms.md": "# Filling in forms",
  "skills/release-notes/SKILL.md": releaseNotesSkill,
  "skills/release-notes/scripts/collect.py": "print('collecting')",
};

function skillNamesIn(preview: SourcePreview): string[] {
  return preview.skills.map((skill) => skill.name);
}

function findSkill(preview: SourcePreview, name: string) {
  const skill = preview.skills.find((candidate) => candidate.name === name);
  if (!skill) {
    throw new Error(`The preview has no Skill named ${name}.`);
  }
  return skill;
}

describe("discovering every Skill in a multi-skill Source", () => {
  it("finds each folder holding a SKILL.md and previews its files and scripts, pinned to that folder", async () => {
    const commit = sandbox.github.publish("acme/skills", {
      files: acmeSkillsFiles,
    });

    const preview = await sandbox.launchEngine().previewSource("acme/skills");

    const sourceOf = (path: string) => ({
      repository: "acme/skills",
      url: "https://github.com/acme/skills",
      path,
      ref: { kind: "branch", name: "main" },
      commitSha: commit.commitSha,
      treeSha: commit.treeShaOf(path),
    });
    expect(preview).toEqual({
      repository: "acme/skills",
      url: "https://github.com/acme/skills",
      path: "",
      ref: { kind: "branch", name: "main" },
      skills: [
        {
          name: "pdf-tools",
          description: "Fill in and merge PDF forms.",
          files: ["SKILL.md", "reference/forms.md"],
          scriptFiles: [],
          source: sourceOf("skills/pdf-tools"),
          libraryStatus: { kind: "not-in-library" },
        },
        {
          name: "release-notes",
          description: "Drafts release notes from merged pull requests.",
          files: ["SKILL.md", "scripts/collect.py"],
          scriptFiles: ["scripts/collect.py"],
          source: sourceOf("skills/release-notes"),
          libraryStatus: { kind: "not-in-library" },
        },
      ],
      rejectedFolders: [],
    });
  });

  it("finds Skills at any depth, including inside hidden folders", async () => {
    sandbox.github.publish("acme/dotfiles", {
      files: {
        ".claude/skills/pdf-tools/SKILL.md": pdfToolsSkill,
        "release-notes/SKILL.md": releaseNotesSkill,
      },
    });

    const preview = await sandbox.launchEngine().previewSource("acme/dotfiles");

    expect(
      preview.skills.map(({ name, source }) => [name, source.path])
    ).toEqual([
      ["pdf-tools", ".claude/skills/pdf-tools"],
      ["release-notes", "release-notes"],
    ]);
  });

  it("treats a repository with a SKILL.md at its root as one Skill, even when its files include other SKILL.md files", async () => {
    const commit = sandbox.github.publish("acme/pdf-tools", {
      files: {
        "SKILL.md": pdfToolsSkill,
        "examples/demo/SKILL.md": releaseNotesSkill,
      },
    });

    const skill = await previewOnlySkill(
      sandbox.launchEngine(),
      "acme/pdf-tools"
    );

    expect(skill).toMatchObject({
      name: "pdf-tools",
      files: ["SKILL.md", "examples/demo/SKILL.md"],
      source: { path: "", treeSha: commit.treeSha },
    });
  });

  it("lists folders that can't be installed, with the reason, next to the valid Skills", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        ...acmeSkillsFiles,
        "skills/broken/SKILL.md": skillMarkdown("name: broken"),
        "skills/linked/SKILL.md": skillMarkdown(
          "name: linked\ndescription: Links elsewhere."
        ),
        "skills/linked/shared.md": { content: "../shared.md", symlink: true },
      },
    });

    const preview = await sandbox.launchEngine().previewSource("acme/skills");

    expect(skillNamesIn(preview)).toEqual(["pdf-tools", "release-notes"]);
    expect(preview.rejectedFolders).toEqual([
      {
        path: "skills/broken",
        problem: "SKILL.md frontmatter needs a description.",
      },
      {
        path: "skills/linked",
        problem:
          "This Skill contains a symbolic link (shared.md), which loadout doesn't support.",
      },
    ]);
  });

  it("can't tell apart folders whose Skills share a name, so it offers neither", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        ...acmeSkillsFiles,
        "legacy/pdf-tools/SKILL.md": pdfToolsSkill,
      },
    });

    const preview = await sandbox.launchEngine().previewSource("acme/skills");

    expect(skillNamesIn(preview)).toEqual(["release-notes"]);
    const problem =
      "Other folders in this Source also hold a Skill named pdf-tools, so loadout can't tell them apart. Link to the folder of the one you want instead.";
    expect(preview.rejectedFolders).toEqual([
      { path: "legacy/pdf-tools", problem },
      { path: "skills/pdf-tools", problem },
    ]);
  });

  it("rejects a Skill whose SKILL.md name doesn't match the folder holding it", async () => {
    sandbox.github.publish("acme/skills", {
      files: { ...acmeSkillsFiles, "skills/pdf/SKILL.md": pdfToolsSkill },
    });
    const engine = sandbox.launchEngine();
    const problem =
      'The Skill name "pdf-tools" in SKILL.md doesn\'t match its folder name "pdf".';

    const preview = await engine.previewSource("acme/skills");

    expect(preview.rejectedFolders).toEqual([{ path: "skills/pdf", problem }]);
    await expect(
      engine.previewSource(
        "https://github.com/acme/skills/tree/main/skills/pdf"
      )
    ).rejects.toThrow(problem);
  });

  it("installs only the chosen Skills, each from its own folder and named after the Skill", async () => {
    const commit = sandbox.github.publish("acme/skills", {
      files: acmeSkillsFiles,
    });
    await sandbox.enableTargets("claude-code");
    const engine = sandbox.launchEngine();
    const preview = await engine.previewSource("acme/skills");

    const installed = await engine.installSkills([
      {
        source: findSkill(preview, "release-notes").source,
        targetIds: ["claude-code"],
      },
    ]);

    expect(installed).toMatchObject([
      {
        name: "release-notes",
        source: {
          repository: "acme/skills",
          path: "skills/release-notes",
          treeSha: commit.treeShaOf("skills/release-notes"),
        },
      },
    ]);
    const expectedFiles = {
      "SKILL.md": releaseNotesSkill,
      "scripts/collect.py": "print('collecting')",
    };
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([
      "release-notes",
    ]);
    expect(
      await filesIn(
        join(sandbox.skillsFolderOf("claude-code"), "release-notes")
      )
    ).toEqual(expectedFiles);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "release-notes"))
    ).toEqual(expectedFiles);
  });

  it("installs several chosen Skills together", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    await sandbox.enableTargets("claude-code", "cursor");
    const engine = sandbox.launchEngine();
    const preview = await engine.previewSource("acme/skills");

    await engine.installSkills([
      {
        source: findSkill(preview, "pdf-tools").source,
        targetIds: ["claude-code", "cursor"],
      },
      {
        source: findSkill(preview, "release-notes").source,
        targetIds: ["cursor"],
      },
    ]);

    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        activeTargets: [
          { id: "claude-code", name: "Claude Code" },
          { id: "cursor", name: "Cursor" },
        ],
      },
      { name: "release-notes", activeTargets: [{ id: "cursor" }] },
    ]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "pdf-tools",
      "release-notes",
    ]);
  });

  it("installs none of the chosen Skills when one of them can't be placed", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    await sandbox.enableTargets("claude-code", "cursor");
    await writeFile(sandbox.skillsFolderOf("cursor"), "not a folder", "utf8");
    const engine = sandbox.launchEngine();
    const preview = await engine.previewSource("acme/skills");

    await expect(
      engine.installSkills([
        {
          source: findSkill(preview, "pdf-tools").source,
          targetIds: ["claude-code"],
        },
        {
          source: findSkill(preview, "release-notes").source,
          targetIds: ["cursor"],
        },
      ])
    ).rejects.toThrow(/EEXIST|ENOTDIR/);
    expect(await engine.listLibrarySkills()).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await readdir(join(sandbox.dataDir, "library"))).toEqual([]);
  });
});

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
      ref: { kind: "branch", name: "main" },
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

describe("tracking a branch or pinning a tag or commit", () => {
  it("tracks the branch named in a branch link", async () => {
    sandbox.github.publish("acme/pdf-tools", {
      files: { "SKILL.md": pdfToolsSkill },
    });
    const next = sandbox.github.publish("acme/pdf-tools", {
      branch: "next",
      files: {
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Also signs PDFs, on the next branch."
        ),
      },
    });

    const skill = await previewOnlySkill(
      sandbox.launchEngine(),
      "https://github.com/acme/pdf-tools/tree/next"
    );

    expect(skill).toMatchObject({
      description: "Also signs PDFs, on the next branch.",
      source: {
        ref: { kind: "branch", name: "next" },
        commitSha: next.commitSha,
      },
    });
  });

  it("tracks a branch whose name contains slashes, scoped to the linked folder", async () => {
    const release = sandbox.github.publish("acme/skills", {
      branch: "release/2.0",
      files: acmeSkillsFiles,
    });

    const preview = await sandbox
      .launchEngine()
      .previewSource(
        "https://github.com/acme/skills/tree/release/2.0/skills/release-notes"
      );

    expect(preview).toMatchObject({
      path: "skills/release-notes",
      ref: { kind: "branch", name: "release/2.0" },
    });
    expect(preview.skills).toMatchObject([
      { name: "release-notes", source: { commitSha: release.commitSha } },
    ]);
  });

  it.each([
    ["a tag link", "https://github.com/acme/pdf-tools/tree/v1.0", "v1.0"],
    [
      "a release link",
      "https://github.com/acme/pdf-tools/releases/tag/v1.0",
      "v1.0",
    ],
  ])(
    "pins the Skill to the tag in %s, even after the default branch moves on",
    async (_kind, link, tag) => {
      const tagged = sandbox.github.publish("acme/pdf-tools", {
        files: { "SKILL.md": pdfToolsSkill },
      });
      sandbox.github.tag("acme/pdf-tools", "v1.0", tagged.commitSha);
      sandbox.github.publish("acme/pdf-tools", {
        files: {
          "SKILL.md": skillMarkdown(
            "name: pdf-tools\ndescription: Now also signs PDFs."
          ),
        },
      });

      const skill = await previewOnlySkill(sandbox.launchEngine(), link);

      expect(skill).toMatchObject({
        description: "Fill in and merge PDF forms.",
        source: {
          ref: { kind: "pinned", name: tag },
          commitSha: tagged.commitSha,
        },
      });
    }
  );

  it.each([
    ["full", (sha: string) => sha],
    ["short", (sha: string) => sha.slice(0, 7)],
  ])(
    "pins the Skill to the commit in a tree or commit link with a %s SHA",
    async (_length, shaInLink) => {
      const pinned = sandbox.github.publish("acme/pdf-tools", {
        files: { "SKILL.md": pdfToolsSkill },
      });
      sandbox.github.publish("acme/pdf-tools", {
        files: {
          "SKILL.md": skillMarkdown(
            "name: pdf-tools\ndescription: Now also signs PDFs."
          ),
        },
      });
      const sha = shaInLink(pinned.commitSha);
      const engine = sandbox.launchEngine();

      for (const link of [
        `https://github.com/acme/pdf-tools/tree/${sha}`,
        `https://github.com/acme/pdf-tools/commit/${sha}`,
      ]) {
        expect(await previewOnlySkill(engine, link)).toMatchObject({
          description: "Fill in and merge PDF forms.",
          source: {
            ref: { kind: "pinned", name: sha },
            commitSha: pinned.commitSha,
          },
        });
      }
    }
  );

  it("records a pinned Skill as pinned in the Library and its manifest", async () => {
    const tagged = sandbox.github.publish("acme/skills", {
      files: acmeSkillsFiles,
    });
    sandbox.github.tag("acme/skills", "v1.0", tagged.commitSha);
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(
      engine,
      "https://github.com/acme/skills/tree/v1.0/skills/pdf-tools"
    );

    await engine.installSkills([{ source, targetIds: [] }]);

    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      {
        name: "pdf-tools",
        source: {
          path: "skills/pdf-tools",
          ref: { kind: "pinned", name: "v1.0" },
          commitSha: tagged.commitSha,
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
      pinnedRef: "v1.0",
      commitSha: tagged.commitSha,
      treeSha: tagged.treeShaOf("skills/pdf-tools"),
    });
  });

  it("explains when a link names no branch, tag, or commit in the repository", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });

    await expect(
      sandbox
        .launchEngine()
        .previewSource("https://github.com/acme/skills/tree/nope/skills")
    ).rejects.toThrow(
      "acme/skills has no branch, tag, or commit that matches that link."
    );
  });
});
