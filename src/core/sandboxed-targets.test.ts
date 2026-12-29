import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { CoreEngine } from "./api";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  revisedPdfToolsFiles,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

async function onlyCopyIn(engine: CoreEngine) {
  return (await engine.listLibrarySkills())[0]?.activeTargets[0]?.copy;
}

it("reports a missing Skills Folder when a file blocks its parent directory", async () => {
  await sandbox.installAiTool("cursor");
  const root = join(sandbox.rootDir, "sandbox");
  await mkdir(root);
  await writeFile(join(root, "cursor"), "not a directory");
  await expect(
    launchDevelopment().openTargetSkillsFolder("cursor")
  ).rejects.toThrow("There's no folder at");
  expect(sandbox.openedFolders).toEqual([]);
});

it("opens only a detected Target's sandbox directory and never launches a file", async () => {
  const engine = launchDevelopment();
  const parent = join(sandbox.rootDir, "sandbox", "cursor");
  const folder = join(parent, "skills");
  await mkdir(parent, { recursive: true });
  await writeFile(folder, "not a directory");
  await sandbox.installAiTool("cursor");
  await expect(engine.openTargetSkillsFolder("cursor")).rejects.toThrow(
    /file instead/
  );
  await removePath(folder);
  await mkdir(folder);
  await engine.openTargetSkillsFolder("cursor");
  await sandbox.hideAiTool("cursor");
  await expect(engine.openTargetSkillsFolder("cursor")).rejects.toThrow(
    /no longer detected/
  );
  expect(sandbox.openedFolders).toEqual([folder]);
});

it("blocks a Library-only install while a real Skills Folder points into the development Library", async () => {
  const library = join(sandbox.dataDir, "library");
  await mkdir(library, { recursive: true });
  await sandbox.installAiTool("cursor");
  const real = sandbox.skillsFolderOf("cursor");
  await linkFolder(library, real);
  const engine = launchDevelopment();
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const { source } = await previewOnlySkill(engine, "acme/pdf-tools");

  function install() {
    return engine.installSkills([{ source, targetIds: [] }]);
  }

  await expect(install()).rejects.toThrow(/overlaps.*data folder/);
  expect(await filesIn(real)).toEqual({});
  await removePath(real);
  await install();
  expect(await filesIn(join(library, "pdf-tools"))).toEqual(pdfToolsFiles);
});

it("does not advertise a private sandbox folder as shared and pauses it if a real AI Tool is pointed there", async () => {
  const root = join(sandbox.rootDir, "sandbox");
  const codex = join(root, "codex");
  const engine = sandbox.launchEngine({
    ...sandbox.localHost(),
    sandboxTargetsDir: root,
    env: { CLAUDE_CONFIG_DIR: codex },
  });
  const target = (await engine.listTargets()).find(({ id }) => id === "codex");
  expect(target?.pause?.kind).toBe("sandbox-folder-clash");
  expect(target?.alsoReadBy).toBeUndefined();
});

it("pauses sandbox writes when a real Skills Folder links in, then catches up after restart", async () => {
  await sandbox.installAiTool("cursor");
  const engine = launchDevelopment();
  await engine.setTargetEnabled("cursor", true);
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const { source } = await previewOnlySkill(engine, "acme/pdf-tools");
  await engine.installSkills([{ source, targetIds: ["cursor"] }]);
  const folder = join(sandbox.rootDir, "sandbox", "cursor", "skills");
  const real = sandbox.skillsFolderOf("cursor");
  await linkFolder(folder, real);
  expect(await engine.listTargets()).toContainEqual(
    expect.objectContaining({
      id: "cursor",
      enabled: false,
      pause: expect.objectContaining({ kind: "sandbox-folder-clash" }),
    })
  );
  const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
    files: revisedPdfToolsFiles,
  });
  await engine.checkForUpdates();
  await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect(await filesIn(join(real, "pdf-tools"))).toEqual(pdfToolsFiles);
  await removePath(real);
  expect(await launchDevelopment().listLibrarySkills()).toMatchObject([
    { activeTargets: [{ id: "cursor", copy: "synced" }] },
  ]);
  expect(await filesIn(join(folder, "pdf-tools"))).toEqual(
    revisedPdfToolsFiles
  );
});

it("pauses a sandbox Target linked into a real Skills Folder until the link is removed", async () => {
  const real = sandbox.skillsFolderOf("cursor");
  await mkdir(real, { recursive: true });
  const engine = launchDevelopment();
  await engine.setTargetEnabled("cursor", true);
  const parent = join(sandbox.rootDir, "sandbox", "cursor");
  await mkdir(parent, { recursive: true });
  const link = join(parent, "skills");
  await linkFolder(real, link);

  async function cursor() {
    return (await engine.listTargets()).find(
      (target) => target.id === "cursor"
    );
  }

  expect(await cursor()).toMatchObject({
    enabled: false,
    pause: { kind: "sandbox-folder-clash" },
  });
  await expect(engine.setTargetEnabled("cursor", true)).rejects.toThrow(
    /sandbox/
  );
  await removePath(link);
  expect(await cursor()).toMatchObject({ enabled: true });
});

it("does not follow a link replacing the sandbox root even when it leads to an empty folder", async () => {
  await sandbox.installAiTool("cursor");
  const engine = launchDevelopment();
  await engine.setTargetEnabled("cursor", true);
  const root = join(sandbox.rootDir, "sandbox");
  const outside = join(sandbox.rootDir, "outside");
  await mkdir(outside);
  await linkFolder(outside, root);
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const { source } = await previewOnlySkill(engine, "acme/pdf-tools");

  function install() {
    return engine.installSkills([{ source, targetIds: ["cursor"] }]);
  }

  await expect(install()).rejects.toThrow(/outside the development sandbox/);
  expect(await filesIn(outside)).toEqual({});
  await removePath(root);
  await install();
  expect(await filesIn(join(root, "cursor", "skills", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
});

function launchDevelopment() {
  return sandbox.launchEngine({
    ...sandbox.localHost(),
    sandboxTargetsDir: join(sandbox.rootDir, "sandbox"),
    env: {
      CLAUDE_CONFIG_DIR: join(sandbox.homeDir, ".cursor"),
      OPENCODE_CONFIG_DIR: join(sandbox.homeDir, ".cursor"),
      GEMINI_CLI_HOME: sandbox.homeDir,
      APPDATA: sandbox.homeDir,
    },
  });
}

it("keeps the development Library across mode changes without claiming a matching real copy", async () => {
  const realCopy = await sandbox.seedTargetFolder(
    "cursor",
    "pdf-tools",
    pdfToolsFiles
  );
  const development = launchDevelopment();
  await development.setTargetEnabled("cursor", true);
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const { source } = await previewOnlySkill(development, "acme/pdf-tools");
  await development.installSkills([{ source, targetIds: ["cursor"] }]);

  const optedIn = sandbox.launchEngine();
  expect(await optedIn.listTargets()).toContainEqual(
    expect.objectContaining({
      id: "cursor",
      enabled: false,
    })
  );
  await optedIn.setTargetEnabled("cursor", true);
  expect((await optedIn.getLibraryOverview()).unmanagedSkills).toMatchObject([
    { folder: realCopy },
  ]);
  expect(await optedIn.listLibrarySkills()).toMatchObject([
    { source, activeTargets: [] },
  ]);
  expect(await launchDevelopment().listLibrarySkills()).toMatchObject([
    { source, activeTargets: [{ id: "cursor", copy: "synced" }] },
  ]);
});

it("preserves Modified real copies across sandbox updates and keeps the sandbox placement independent", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  const realCopy = await sandbox.seedTargetFolder(
    "cursor",
    "pdf-tools",
    pdfToolsLocalChange
  );
  const development = launchDevelopment();
  await development.setTargetEnabled("cursor", true);
  const copy = { skillName: "pdf-tools", targetId: "cursor" } as const;
  await development.setSkillActiveInTarget({ ...copy, active: true });
  const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
    files: revisedPdfToolsFiles,
  });
  await development.checkForUpdates();
  await development.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect(await onlyCopyIn(launchDevelopment())).toBe("synced");
  expect(await onlyCopyIn(sandbox.launchEngine())).toBe("modified");
  await development.setSkillActiveInTarget({ ...copy, active: false });
  expect(await onlyCopyIn(sandbox.launchEngine())).toBe("modified");
  expect(await filesIn(realCopy)).toEqual({
    ...pdfToolsFiles,
    ...pdfToolsLocalChange,
  });
});

it("catches up a Synced real copy only after opting back in", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  const real = sandbox.skillFolderIn("cursor", "pdf-tools");
  const development = launchDevelopment();
  const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
    files: revisedPdfToolsFiles,
  });
  await development.checkForUpdates();
  await development.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect(await filesIn(real)).toEqual(pdfToolsFiles);

  await sandbox.launchEngine().listLibrarySkills();
  expect(await filesIn(real)).toEqual(revisedPdfToolsFiles);
});

it("leaves a real copy Unmanaged after removing the Skill from the shared development Library in sandbox mode", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  const real = sandbox.skillFolderIn("cursor", "pdf-tools");
  await launchDevelopment().removeSkillFromLibrary("pdf-tools");

  const optedIn = sandbox.launchEngine();
  expect(await optedIn.listLibrarySkills()).toEqual([]);
  expect((await optedIn.getLibraryOverview()).unmanagedSkills).toMatchObject([
    { folder: real },
  ]);
  expect(await filesIn(real)).toEqual(pdfToolsFiles);
});

it("detects AI Tools through host settings but confines their copies to independent sandbox folders", async () => {
  const realCopy = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
    ...pdfToolsFiles,
    ...pdfToolsLocalChange,
  });
  const before = await filesIn(sandbox.homeDir);
  const engine = launchDevelopment();
  const targets = await engine.listTargets();

  for (const target of targets) {
    expect(target.skillsFolder).toBe(
      join(sandbox.rootDir, "sandbox", target.id, "skills")
    );
    expect(target.pause).toBeUndefined();
  }

  const targetIds = ["claude-code", "cursor", "opencode"] as const;

  for (const id of targetIds) {
    await engine.setTargetEnabled(id, true);
  }

  expect((await engine.getLibraryOverview()).unmanagedSkills).toEqual([]);
  sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const { source } = await previewOnlySkill(engine, "acme/pdf-tools");
  await engine.installSkills([{ source, targetIds: [...targetIds] }]);

  for (const id of targetIds) {
    expect(
      await filesIn(join(sandbox.rootDir, "sandbox", id, "skills", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  }

  expect(await filesIn(realCopy)).toMatchObject(pdfToolsLocalChange);
  expect(await filesIn(sandbox.homeDir)).toEqual(before);
});
