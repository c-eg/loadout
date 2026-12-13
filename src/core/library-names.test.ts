import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn } from "./testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

const otherPdfToolsFiles = {
  "SKILL.md": skillMarkdown(
    "name: pdf-tools\ndescription: A different PDF Skill."
  ),
};

async function expectLibraryToHoldOriginalPdfTools() {
  expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
    { name: "pdf-tools", source: { repository: "acme/pdf-tools", path: "" } },
  ]);
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
}

describe("re-adding a Skill from the same Source", () => {
  it("recognizes legacy root Sources and preserves their placements when adding a second Skill", async () => {
    await sandbox.enableTargets("cursor");
    const original = await sandbox.installSkill(
      "acme/pdf-tools",
      pdfToolsFiles,
      ["cursor"]
    );
    const path = join(sandbox.dataDir, "library.json");
    const legacy = JSON.parse(
      await readFile(path, "utf8"),
      (key, value: unknown) => (key === "path" ? undefined : value)
    ) as unknown;
    await writeFile(path, JSON.stringify(legacy));
    const restarted = sandbox.launchEngine();
    expect(
      (await previewOnlySkill(restarted, "acme/pdf-tools")).libraryStatus.kind
    ).toBe("already-in-library");
    sandbox.github.publish("acme/other", {
      files: {
        "tools/SKILL.md": skillMarkdown(
          "name: release-notes\ndescription: Drafts notes."
        ),
      },
    });
    const { source } = await previewOnlySkill(restarted, "acme/other");
    await restarted.installSkills([{ source, targetIds: [] }]);
    expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([
      original,
      expect.objectContaining({ name: "release-notes" }),
    ]);
    expect(
      await filesIn(join(sandbox.skillsFolderOf("cursor"), original.name))
    ).toEqual(pdfToolsFiles);
  });

  it.each([
    "acme/pdf-tools",
    "https://github.com/ACME/PDF-Tools",
    "https://github.com/acme/pdf-tools/tree/main",
  ])(
    "marks the Skill as already in the Library when previewing %j",
    async (input) => {
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);

      const skill = await previewOnlySkill(sandbox.launchEngine(), input);

      expect(skill.libraryStatus).toEqual({ kind: "already-in-library" });
    }
  );

  it("refuses to install the same Skill twice and leaves the Library copy as it is", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    sandbox.github.publish("acme/pdf-tools", {
      files: {
        "SKILL.md": skillMarkdown(
          "name: pdf-tools\ndescription: Now also signs PDFs."
        ),
      },
    });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(engine, "acme/pdf-tools");

    await expect(
      engine.installSkills([{ source, targetIds: [] }])
    ).rejects.toThrow("pdf-tools is already in your Library.");
    await expectLibraryToHoldOriginalPdfTools();
  });

  it("marks only the Skills already in the Library when previewing a multi-skill Source", async () => {
    const files = {
      "skills/pdf-tools/SKILL.md": pdfToolsSkill,
      "skills/release-notes/SKILL.md": skillMarkdown(
        "name: release-notes\ndescription: Drafts release notes."
      ),
    };
    sandbox.github.publish("acme/skills", { files });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(
      engine,
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );
    await engine.installSkills([{ source, targetIds: [] }]);

    const preview = await engine.previewSource("acme/skills");

    expect(
      preview.skills.map(({ name, libraryStatus }) => [name, libraryStatus])
    ).toEqual([
      ["pdf-tools", { kind: "already-in-library" }],
      ["release-notes", { kind: "not-in-library" }],
    ]);
  });
});

describe("adding a same-named Skill from a different Source", () => {
  it("marks the Skill as a name conflict, naming the Source of the Skill already in the Library", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    sandbox.github.publish("someone-else/pdf-tools", {
      files: otherPdfToolsFiles,
    });

    const skill = await previewOnlySkill(
      sandbox.launchEngine(),
      "someone-else/pdf-tools"
    );

    expect(skill.libraryStatus).toEqual({
      kind: "name-conflict",
      explanation:
        "Your Library already has a Skill named pdf-tools from acme/pdf-tools. Remove that Skill from your Library first if you want to install this one instead.",
    });
  });

  it("blocks the install and never replaces or rewrites the Skill already in the Library", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    sandbox.github.publish("someone-else/pdf-tools", {
      files: otherPdfToolsFiles,
    });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(engine, "someone-else/pdf-tools");

    await expect(
      engine.installSkills([{ source, targetIds: ["claude-code"] }])
    ).rejects.toThrow(
      "Your Library already has a Skill named pdf-tools from acme/pdf-tools. Remove that Skill from your Library first if you want to install this one instead."
    );
    await expectLibraryToHoldOriginalPdfTools();
    expect(
      await filesIn(join(sandbox.skillsFolderOf("claude-code"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("treats a same-named Skill in another folder of the same repository as a different Source", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        "skills/pdf-tools/SKILL.md": pdfToolsSkill,
        "legacy/pdf-tools/SKILL.md": pdfToolsSkill,
      },
    });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(
      engine,
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );
    await engine.installSkills([{ source, targetIds: [] }]);

    const legacy = await previewOnlySkill(
      engine,
      "https://github.com/acme/skills/tree/main/legacy/pdf-tools"
    );

    expect(legacy.libraryStatus).toEqual({
      kind: "name-conflict",
      explanation:
        "Your Library already has a Skill named pdf-tools from the skills/pdf-tools folder of acme/skills. Remove that Skill from your Library first if you want to install this one instead.",
    });
  });

  it("still says which same-named folder is already in the Library when the whole repository is pasted", async () => {
    sandbox.github.publish("acme/skills", {
      files: {
        "skills/pdf-tools/SKILL.md": pdfToolsSkill,
        "legacy/pdf-tools/SKILL.md": pdfToolsSkill,
      },
    });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(
      engine,
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );
    await engine.installSkills([{ source, targetIds: [] }]);

    const preview = await engine.previewSource("acme/skills");

    expect(
      preview.skills.map((skill) => [
        skill.source.path,
        skill.libraryStatus.kind,
      ])
    ).toEqual([
      ["legacy/pdf-tools", "name-conflict"],
      ["skills/pdf-tools", "already-in-library"],
    ]);
    expect(preview.rejectedFolders).toEqual([]);
  });

  it("can install the other Skill once the existing one is removed from the Library", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    sandbox.github.publish("someone-else/pdf-tools", {
      files: otherPdfToolsFiles,
    });
    const engine = sandbox.launchEngine();
    await engine.removeSkillFromLibrary("pdf-tools");
    const { source, libraryStatus } = await previewOnlySkill(
      engine,
      "someone-else/pdf-tools"
    );

    expect(libraryStatus).toEqual({ kind: "not-in-library" });
    expect(
      await engine.installSkills([{ source, targetIds: [] }])
    ).toMatchObject([
      { name: "pdf-tools", source: { repository: "someone-else/pdf-tools" } },
    ]);
  });
});

describe("choosing two same-named Skills at once", () => {
  it("refuses to install two Skills with the same name together", async () => {
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    sandbox.github.publish("someone-else/pdf-tools", {
      files: otherPdfToolsFiles,
    });
    const engine = sandbox.launchEngine();
    const first = await previewOnlySkill(engine, "acme/pdf-tools");
    const second = await previewOnlySkill(engine, "someone-else/pdf-tools");

    await expect(
      engine.installSkills([
        { source: first.source, targetIds: [] },
        { source: second.source, targetIds: [] },
      ])
    ).rejects.toThrow(
      "Only one Skill named pdf-tools can be installed at a time."
    );
    expect(await engine.listLibrarySkills()).toEqual([]);
  });
});
