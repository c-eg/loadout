import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, removePath } from "./testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

function revised(name: string) {
  return { ...namedSkillFiles(name), guide: "new" };
}

it("shows a returning Target's new placements alongside Modified, Missing and Unmanaged Skills", async () => {
  await sandbox.enableTargets("cursor");
  const names = ["charts", "forms", "slides"];

  for (const name of names) {
    await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
      "cursor",
    ]);
  }

  const forms = await sandbox.seedTargetFolder("cursor", "forms", {
    notes: "mine",
  });
  const slides = sandbox.skillFolderIn("cursor", "slides");
  await removePath(slides);
  const local = await sandbox.seedTargetFolder(
    "cursor",
    "local",
    namedSkillFiles("local")
  );
  const cursor = await sandbox.hideAiTool("cursor");
  const engine = sandbox.launchEngine();
  const updates = names.map((skillName) => {
    const { commitSha } = sandbox.github.publish(`acme/${skillName}`, {
      files: revised(skillName),
    });

    return { skillName, commitSha };
  });
  await engine.checkForUpdates();
  await engine.updateSkills(updates);
  await cursor.restore();

  const overview = await engine.getLibraryOverview();
  expect(overview.targets.filter(({ enabled }) => enabled)).toMatchObject([
    { id: "cursor", enabled: true },
  ]);
  expect(overview.skills).toMatchObject([
    { name: "charts", activeTargets: [{ id: "cursor", copy: "synced" }] },
    { name: "forms", activeTargets: [{ id: "cursor", copy: "modified" }] },
    { name: "slides", activeTargets: [{ id: "cursor", copy: "missing" }] },
  ]);
  expect(overview.unmanagedSkills).toEqual([
    {
      name: "local",
      description: "Test Skill.",
      folder: local,
      target: { id: "cursor", name: "Cursor" },
    },
  ]);

  for (const name of names) {
    expect(await filesIn(join(sandbox.dataDir, "library", name))).toEqual(
      revised(name)
    );
  }

  expect(await filesIn(sandbox.skillFolderIn("cursor", "charts"))).toEqual(
    revised("charts")
  );
  expect(await filesIn(forms)).toEqual({
    ...namedSkillFiles("forms"),
    notes: "mine",
  });
  await expect(lstat(slides)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await filesIn(local)).toEqual(namedSkillFiles("local"));
  expect(await sandbox.launchEngine().getLibraryOverview()).toEqual(overview);
});

it("skips Paused Targets and defers catch-up during a data folder clash", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  await sandbox.seedTargetFolder("cursor", "local", namedSkillFiles("local"));
  const paused = sandbox.launchEngineWithOpenCodeClash("cursor");
  const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
    files: revisedPdfToolsFiles,
  });
  await paused.checkForUpdates();
  await paused.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  const copy = sandbox.skillFolderIn("cursor", "pdf-tools");
  const whilePaused = await paused.getLibraryOverview();
  expect(whilePaused.targets.find(({ id }) => id === "cursor")).toMatchObject({
    enabled: false,
    pause: { kind: "skills-folder-clash" },
  });
  expect(whilePaused).toMatchObject({
    skills: [{ activeTargets: [{ id: "cursor", copy: "not-checked" }] }],
    unmanagedSkills: [],
  });
  expect(await filesIn(copy)).toEqual(pdfToolsFiles);

  const clash = sandbox.launchEngineWithEnv({
    CLAUDE_CONFIG_DIR: sandbox.dataDir,
  });
  expect(await clash.getLibraryOverview()).toMatchObject({
    skills: [{ activeTargets: [{ id: "cursor", copy: "synced" }] }],
    unmanagedSkills: [{ name: "local" }],
  });
  expect(await filesIn(copy)).toEqual(pdfToolsFiles);
  await sandbox.launchEngine().getLibraryOverview();
  expect(await filesIn(copy)).toEqual(revisedPdfToolsFiles);
});

it("still opens if a tool comes back after the Library's own copy was deleted", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
  const cursor = await sandbox.hideAiTool("cursor");
  const engine = sandbox.launchEngine();
  const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
    files: revisedPdfToolsFiles,
  });
  await engine.checkForUpdates();
  await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  await removePath(join(sandbox.dataDir, "library", "pdf-tools"));
  await cursor.restore();

  // Its copy stays as it was placed until there is something to replace it with.
  expect(await engine.getLibraryOverview()).toMatchObject({
    skills: [{ activeTargets: [{ id: "cursor", copy: "synced" }] }],
  });
  expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
});
