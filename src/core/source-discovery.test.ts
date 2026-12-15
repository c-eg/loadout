import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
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
  it("finds each folder holding a SKILL.md and previews its files and scripts", async () => {
    const commit = sandbox.github.publish("acme/skills", {
      files: acmeSkillsFiles,
    });

    const preview = await sandbox.launchEngine().previewSource("acme/skills");

    const sourceOf = (path: string) => ({
      repository: "acme/skills",
      url: "https://github.com/acme/skills",
      path,
      branch: "main",
      commitSha: commit.commitSha,
      treeSha: commit.treeShaOf(path),
    });
    expect(preview).toEqual({
      repository: "acme/skills",
      url: "https://github.com/acme/skills",
      path: "",
      branch: "main",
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

  it("keeps searching beneath invalid and unsupported ancestors, stopping at a valid Skill", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        "SKILL.md": skillMarkdown("name: broken"),
        "tools/SKILL.md": pdfToolsSkill,
        "tools/broken-link": { content: "../other", symlink: true },
        "tools/pdf/SKILL.md": pdfToolsSkill,
        "tools/pdf/demo/SKILL.md": releaseNotesSkill,
        "notes/SKILL.md": releaseNotesSkill,
      },
    });
    const preview = await sandbox.launchEngine().previewSource("acme/skills");
    expect(preview.skills.map((skill) => skill.source.path)).toEqual([
      "notes",
      "tools/pdf",
    ]);
    expect(preview.rejectedFolders.map((folder) => folder.path)).toEqual([
      "",
      "tools",
    ]);
    expect(findSkill(preview, "pdf-tools").files).toContain("demo/SKILL.md");
  });

  it("keeps valid descendants of a parent with malformed frontmatter", async () => {
    sandbox.github.publish("acme/skills", {
      files: { "SKILL.md": "missing frontmatter", ...acmeSkillsFiles },
    });
    const preview = await sandbox.launchEngine().previewSource("acme/skills");
    expect(skillNamesIn(preview)).toEqual(["pdf-tools", "release-notes"]);
    expect(preview.rejectedFolders).toEqual([
      { path: "", problem: expect.stringContaining("frontmatter") },
    ]);
  });

  it("bounds simultaneous entry-point downloads and reports a failed folder alongside the rest", async ({
    onTestFinished,
  }) => {
    const count = 20;
    sandbox.github.publish("acme/skills", {
      files: Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `folder-${index}/SKILL.md`,
          pdfToolsSkill,
        ])
      ),
    });
    let active = 0;
    let peak = 0;
    const fetch = globalThis.fetch;
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        if (!String(input).endsWith("/SKILL.md")) return fetch(input, init);
        peak = Math.max(peak, ++active);
        try {
          const response = await fetch(input, init);
          if (String(input).endsWith("/folder-3/SKILL.md")) {
            await response.body?.cancel();
            return new Response(null, { status: 404 });
          }
          return response;
        } finally {
          active--;
        }
      });
    onTestFinished(() => spy.mockRestore());
    const preview = await sandbox.launchEngine().previewSource("acme/skills");
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThan(count);
    expect(preview.skills).toHaveLength(count - 1);
    expect(preview.rejectedFolders).toEqual([
      { path: "folder-3", problem: expect.stringContaining("404") },
    ]);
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
          "This Skill contains a symbolic link (shared.md), which Loadout doesn't support.",
      },
    ]);
  });

  it("offers every valid folder even when two folders declare the same Skill name, so the user can choose one", async () => {
    const legacyPdfSkill = skillMarkdown(
      "name: pdf-tools\ndescription: Older PDF helper."
    );
    sandbox.github.publish("acme/skills", {
      files: {
        ...acmeSkillsFiles,
        "legacy/pdf-tools/SKILL.md": legacyPdfSkill,
      },
    });
    await sandbox.enableTargets("claude-code");
    const engine = sandbox.launchEngine();

    const preview = await engine.previewSource("acme/skills");

    expect(
      preview.skills.map(({ name, source }) => [name, source.path])
    ).toEqual([
      ["pdf-tools", "legacy/pdf-tools"],
      ["pdf-tools", "skills/pdf-tools"],
      ["release-notes", "skills/release-notes"],
    ]);
    expect(preview.rejectedFolders).toEqual([]);

    const chosen = preview.skills.find(
      (skill) => skill.source.path === "legacy/pdf-tools"
    );
    if (!chosen) {
      throw new Error("Expected legacy/pdf-tools in preview.");
    }
    await engine.installSkills([
      { source: chosen.source, targetIds: ["claude-code"] },
    ]);
    expect(
      await filesIn(join(sandbox.skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual({ "SKILL.md": legacyPdfSkill });
  });

  it("accepts a Skill whose remote subfolder name differs from SKILL.md's name and places it under the SKILL.md name", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        "packages/pdf/skill/SKILL.md": pdfToolsSkill,
        "packages/pdf/skill/reference/forms.md": "# Filling in forms",
      },
    });
    await sandbox.enableTargets("claude-code");
    const engine = sandbox.launchEngine();

    const skill = await previewOnlySkill(engine, "acme/skills");

    expect(skill).toMatchObject({
      name: "pdf-tools",
      source: { path: "packages/pdf/skill" },
    });
    await engine.installSkills([
      { source: skill.source, targetIds: ["claude-code"] },
    ]);
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([
      "pdf-tools",
    ]);
    expect(await readdir(join(sandbox.dataDir, "library"))).toEqual([
      "pdf-tools",
    ]);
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
    expect(
      (await readdir(sandbox.skillsFolderOf("cursor"))).toSorted()
    ).toEqual(["pdf-tools", "release-notes"]);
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
