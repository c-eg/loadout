import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn } from "./testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const source = {
  repository: "acme/pdf-tools",
  url: "https://github.com/acme/pdf-tools",
  path: "",
  branch: "main",
  commitSha: "abc",
  treeSha: "def",
};
const record = {
  description: "Fills in forms.",
  source,
  contentHash: "sha256:0",
  targets: {},
};

function libraryOf(skill: unknown) {
  return JSON.stringify({ skills: { "pdf-tools": skill } });
}

async function save(name: string, data: string | Buffer) {
  const path = join(sandbox.dataDir, name);
  await mkdir(sandbox.dataDir, { recursive: true });
  await writeFile(path, data);

  return path;
}

it.each([
  "",
  "{",
  "null",
  "[]",
  "{}",
  '{"skills":null}',
  libraryOf({}),
  libraryOf({ ...record, source: { ...source, commitSha: undefined } }),
  libraryOf({ ...record, targets: { cursor: {} } }),
  libraryOf({ ...record, installation: 5 }),
  libraryOf({ ...record, executeBits: { "run.sh": "73" } }),
  JSON.stringify({ skills: { "": record } }),
  JSON.stringify({ skills: { "../pdf-tools": record } }),
])(
  "says which file is damaged and where it is if the Library's record is %j",
  async (damaged) => {
    const path = await save("library.json", damaged);
    await expect(sandbox.launchEngine().getLibraryOverview()).rejects.toThrow(
      `library.json is damaged. Loadout left it unchanged in ${sandbox.dataDir}.`
    );
    expect(await readFile(path, "utf8")).toBe(damaged);
  }
);

it("opens the folder a damaged Library is in", async () => {
  await save("library.json", "{");
  await sandbox.launchEngine().openDataFolder();
  expect(sandbox.openedFolders).toEqual([sandbox.dataDir]);
});

it("counts text it can't read exactly as damage", async () => {
  const damaged = Buffer.from(
    libraryOf({ ...record, description: "Remplit é" }),
    "latin1"
  );
  const path = await save("library.json", damaged);
  await expect(sandbox.launchEngine().getLibraryOverview()).rejects.toThrow(
    "library.json is damaged"
  );
  expect(await readFile(path)).toEqual(damaged);
});

it("never writes over a damaged Library, whatever the user tries to change", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  sandbox.github.publish("acme/forms", { files: namedSkillFiles("forms") });
  const engine = sandbox.launchEngine();
  const forms = await previewOnlySkill(engine, "acme/forms");
  const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
    files: revisedPdfToolsFiles,
  });
  await engine.checkForUpdates();
  const damaged = '{"skills":{"pdf-tools":{}}}';
  await save("library.json", damaged);
  const before = [
    await filesIn(sandbox.dataDir),
    await filesIn(sandbox.homeDir),
  ];

  for (const change of [
    () => engine.installSkills([{ source: forms.source, targetIds: [] }]),
    () => engine.updateSkills([{ skillName: "pdf-tools", commitSha }]),
    () => engine.removeSkillFromLibrary("pdf-tools"),
    () => engine.setTargetEnabled("cursor", false),
  ]) {
    await expect(change()).rejects.toThrow("library.json is damaged");
  }

  expect([
    await filesIn(sandbox.dataDir),
    await filesIn(sandbox.homeDir),
  ]).toEqual(before);
});

it("opens a Library saved by the first version", async () => {
  await sandbox.enableTargets("cursor");
  const installed = await sandbox.installSkill(
    "acme/pdf-tools",
    pdfToolsFiles,
    ["cursor"]
  );
  const { path: _path, ...firstSource } = installed.source;
  const first = {
    description: installed.description,
    source: firstSource,
    contentHash: "",
    targets: { cursor: { contentHash: "" } },
  };
  const saved = JSON.parse(
    await readFile(join(sandbox.dataDir, "library.json"), "utf8")
  ) as { skills: Record<string, typeof first> };
  const { contentHash } = saved.skills["pdf-tools"]!;
  first.contentHash = first.targets.cursor.contentHash = contentHash;
  await save("library.json", libraryOf(first));
  expect(await sandbox.launchEngine().listLibrarySkills()).toEqual([installed]);
});

it("keeps what another version recorded when it saves the Library", async () => {
  await sandbox.enableTargets("cursor");
  const other = {
    ...record,
    source: { ...source, tag: "v2" },
    targets: { "another-tool": { contentHash: "sha256:0", placedAt: 5 } },
    pinned: true,
  };
  const path = await save(
    "library.json",
    JSON.stringify({ skills: { other }, version: 2 })
  );
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
    skills: { other, "pdf-tools": { description: expect.any(String) } },
    version: 2,
  });
});

it.each([
  "{",
  "null",
  "{}",
  '{"builtInTargets":null}',
  '{"builtInTargets":{"cursor":{"enabled":"yes"}}}',
  '{"builtInTargets":{"cursor":{"enabled":true},"codex":{"enabled":"yes"}}}',
])(
  "opens the Library with every AI tool off if the saved choices are %j",
  async (damaged) => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const copy = sandbox.skillFolderIn("cursor", "pdf-tools");
    const path = await save("targets.json", damaged);
    const engine = sandbox.launchEngine();
    const { skills, targets, targetSettingsDamaged } =
      await engine.getLibraryOverview();
    expect(targetSettingsDamaged).toBe(true);
    expect(skills).toMatchObject([{ name: "pdf-tools" }]);
    expect(targets.filter(({ enabled }) => enabled)).toEqual([]);
    expect(await filesIn(copy)).toEqual(pdfToolsFiles);
    expect(await readFile(path, "utf8")).toBe(damaged);

    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: revisedPdfToolsFiles,
    });
    await engine.checkForUpdates();
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect(await filesIn(copy)).toEqual(pdfToolsFiles);
    expect(await readFile(path, "utf8")).toBe(damaged);

    await engine.setTargetEnabled("cursor", true);
    expect(await filesIn(copy)).toEqual(revisedPdfToolsFiles);
    const reopened = await sandbox.launchEngine().getLibraryOverview();
    expect(reopened).toMatchObject({
      skills: [{ activeTargets: [{ id: "cursor", copy: "synced" }] }],
    });
    expect(reopened).not.toHaveProperty("targetSettingsDamaged");
  }
);

it("keeps what another version saved when an AI tool is turned on", async () => {
  await sandbox.installAiTool("cursor");
  const path = await save(
    "targets.json",
    JSON.stringify({
      builtInTargets: { "another-tool": { enabled: true, since: 5 } },
      version: 2,
    })
  );
  await sandbox.launchEngine().setTargetEnabled("cursor", true);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
    builtInTargets: {
      "another-tool": { enabled: true, since: 5 },
      cursor: { enabled: true },
    },
    version: 2,
  });
});
