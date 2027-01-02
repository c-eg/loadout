import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { CoreEngine } from "./api";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn } from "./testing/folder-files";
import { gate } from "./testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
  skillMarkdown,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/examples";

/** Searches a Source, then adds the named Skills it found. */
async function add(engine: CoreEngine, sourceInput: string, names: string[]) {
  const { skills } = await engine.previewSource(sourceInput);
  await engine.installSkills(
    skills
      .filter(({ name }) => names.includes(name))
      .map(({ source }) => ({ source, targetIds: [] }))
  );
}

it("remembers every Skill found by the search that led to the first addition", async () => {
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "beta", "gamma"]),
  });
  const engine = sandbox.launchEngine();
  await add(engine, repository, ["alpha"]);
  const expected = [{ repository, skillNames: ["alpha", "beta", "gamma"] }];
  expect((await engine.getLibraryOverview()).fullSearches).toEqual(expected);
  expect(
    (await sandbox.launchEngine().getLibraryOverview()).fullSearches
  ).toEqual(expected);
});

async function searchesAfterRestart() {
  const { fullSearches } = await sandbox.launchEngine().getLibraryOverview();

  return fullSearches;
}

it.each([
  repository,
  "ACME/Examples",
  `https://github.com/${repository}`,
  `https://github.com/${repository}/tree/main`,
])("replaces the names when %s is searched again", async (link) => {
  sandbox.github.publish(repository, { files: collectionFiles(["alpha"]) });
  const engine = sandbox.launchEngine();
  await add(engine, repository, ["alpha"]);
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "delta"]),
  });
  await engine.previewSource(link);
  expect(await searchesAfterRestart()).toEqual([
    { repository, skillNames: ["alpha", "delta"] },
  ]);
});

it.each([
  ["a folder", `https://github.com/${repository}/tree/main/skills`],
  [
    "the SKILL.md at the root",
    `https://github.com/${repository}/blob/main/SKILL.md`,
  ],
])("doesn't count a link to %s as a full search", async (_what, link) => {
  sandbox.github.publish(repository, {
    files: {
      ...namedSkillFiles("root"),
      "skills/alpha/SKILL.md": namedSkillFiles("alpha")["SKILL.md"],
    },
  });
  const engine = sandbox.launchEngine();
  await add(engine, link, ["root", "alpha"]);
  const overview = await engine.getLibraryOverview();
  expect(overview.skills).toHaveLength(1);
  expect(overview.fullSearches).toBeUndefined();
  await engine.previewSource(repository);
  const known = [{ repository, skillNames: ["root"] }];
  expect(await searchesAfterRestart()).toEqual(known);
  await engine.previewSource(link);
  expect(await searchesAfterRestart()).toEqual(known);
});

it("names each usable Skill once and leaves rejected folders out", async () => {
  sandbox.github.publish(repository, {
    files: {
      ...collectionFiles(["alpha", "beta"]),
      "legacy/alpha/SKILL.md": namedSkillFiles("alpha")["SKILL.md"],
      "broken/SKILL.md": skillMarkdown("name: broken"),
    },
  });
  const engine = sandbox.launchEngine();
  await add(engine, repository, ["beta"]);
  expect((await engine.getLibraryOverview()).fullSearches).toEqual([
    { repository, skillNames: ["alpha", "beta"] },
  ]);
});

it("forgets a repository once its last Skill is removed", async () => {
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "beta", "gamma"]),
  });
  const engine = sandbox.launchEngine();
  await add(engine, repository, ["alpha", "beta"]);
  await engine.removeSkillFromLibrary("alpha");
  const known = [{ repository, skillNames: ["alpha", "beta", "gamma"] }];
  expect((await engine.getLibraryOverview()).fullSearches).toEqual(known);
  await engine.removeSkillFromLibrary("beta");
  await add(engine, `https://github.com/${repository}/tree/main/alpha`, [
    "alpha",
  ]);
  const { skills, fullSearches } = await engine.getLibraryOverview();
  expect(skills).toHaveLength(1);
  expect(fullSearches).toBeUndefined();
  expect(await searchesAfterRestart()).toBeUndefined();
});

it("keeps a search to itself until a Skill from the repository is added", async () => {
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "beta"]),
  });
  const engine = sandbox.launchEngine();
  await engine.previewSource(repository);
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
  const known = [{ repository: "acme/pdf-tools", skillNames: ["pdf-tools"] }];
  expect((await engine.getLibraryOverview()).fullSearches).toBeUndefined();
  expect(await searchesAfterRestart()).toEqual(known);
  await add(
    sandbox.launchEngine(),
    `https://github.com/${repository}/tree/main/alpha`,
    ["alpha"]
  );
  expect(await searchesAfterRestart()).toEqual(known);
});

it("keeps the names it has if a full search fails", async () => {
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "beta"]),
  });
  const engine = sandbox.launchEngine();
  await add(engine, repository, ["alpha"]);
  const known = [{ repository, skillNames: ["alpha", "beta"] }];
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha"]),
    truncated: true,
  });
  await expect(engine.previewSource(repository)).rejects.toThrow(
    /too many files/
  );
  sandbox.github.simulateRateLimit();
  await expect(engine.previewSource(repository)).rejects.toThrow(/rate limit/);
  expect((await engine.getLibraryOverview()).fullSearches).toEqual(known);
  expect(await searchesAfterRestart()).toEqual(known);
});

it("keeps the names from whichever full search started last", async () => {
  const { treeSha } = sandbox.github.publish(repository, {
    files: collectionFiles(["alpha"]),
  });
  const engine = sandbox.launchEngine();
  await add(engine, repository, ["alpha"]);
  const { waiting, release } = gate();
  sandbox.github.pauseResponsesUntil(waiting, treeSha);
  const earlier = engine.previewSource(repository);
  await vi.waitFor(() => expect(sandbox.github.branchRequests).toHaveLength(2));
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "delta"]),
  });
  await engine.previewSource(repository);
  release();
  expect((await earlier).skills).toHaveLength(1);
  const known = [{ repository, skillNames: ["alpha", "delta"] }];
  expect((await engine.getLibraryOverview()).fullSearches).toEqual(known);
  expect(await searchesAfterRestart()).toEqual(known);
});

it("still searches, adds and removes while the names can't be read or saved", async () => {
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "beta"]),
  });
  const path = join(sandbox.dataDir, "full-searches.json");
  await mkdir(path, { recursive: true });
  const engine = sandbox.launchEngine();
  await add(engine, repository, ["alpha"]);
  await engine.previewSource(repository);
  const { skills, fullSearches } = await engine.getLibraryOverview();
  expect(skills).toHaveLength(1);
  expect(fullSearches).toEqual([{ repository, skillNames: ["alpha", "beta"] }]);
  await engine.removeSkillFromLibrary("alpha");
  expect((await engine.getLibraryOverview()).skills).toEqual([]);
});

it("forgets a removed repository even if that couldn't be saved", async () => {
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "beta"]),
  });
  await add(sandbox.launchEngine(), repository, ["alpha"]);
  const path = join(sandbox.dataDir, "full-searches.json");
  const saved = await readFile(path);
  await sandbox.launchEngine().removeSkillFromLibrary("alpha");
  await writeFile(path, saved);
  await add(
    sandbox.launchEngine(),
    `https://github.com/${repository}/tree/main/alpha`,
    ["alpha"]
  );
  expect(await searchesAfterRestart()).toBeUndefined();
});

it("matches repositories whatever their letter case", async () => {
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "beta"]),
  });
  const engine = sandbox.launchEngine();
  const { source } = await previewOnlySkill(
    engine,
    `https://github.com/${repository}/tree/main/alpha`
  );
  await engine.installSkills([
    { source: { ...source, repository: "ACME/Examples" }, targetIds: [] },
  ]);
  await engine.previewSource(repository);
  expect(await searchesAfterRestart()).toEqual([
    { repository, skillNames: ["alpha", "beta"] },
  ]);
  await engine.removeSkillFromLibrary("alpha");
  await add(engine, `https://github.com/${repository}/tree/main/beta`, [
    "beta",
  ]);
  expect((await engine.getLibraryOverview()).fullSearches).toBeUndefined();
});

it("leaves new Skills for the next full search to find", async () => {
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "beta"]),
  });
  const engine = sandbox.launchEngine();
  await add(engine, repository, ["alpha"]);
  const { commitSha } = sandbox.github.publish(repository, {
    files: {
      ...collectionFiles(["alpha", "beta", "delta"]),
      "alpha/guide.md": "new",
    },
  });
  await engine.checkForUpdates();
  await engine.updateSkills([{ skillName: "alpha", commitSha }]);
  const requests = sandbox.github.apiRequests.length;
  expect((await engine.getLibraryOverview()).fullSearches).toEqual([
    { repository, skillNames: ["alpha", "beta"] },
  ]);
  expect(sandbox.github.apiRequests).toHaveLength(requests);
});

it("doesn't save a full search while Loadout's data folder is a Skills Folder", async () => {
  sandbox.github.publish(repository, { files: collectionFiles(["alpha"]) });
  await add(sandbox.launchEngine(), repository, ["alpha"]);
  sandbox.github.publish(repository, {
    files: collectionFiles(["alpha", "delta"]),
  });
  const clash = sandbox.launchEngineWithEnv({
    CLAUDE_CONFIG_DIR: sandbox.dataDir,
  });
  const before = await filesIn(sandbox.dataDir);
  await clash.previewSource(repository);
  expect(await filesIn(sandbox.dataDir)).toEqual(before);
  expect((await clash.getLibraryOverview()).fullSearches).toEqual([
    { repository, skillNames: ["alpha", "delta"] },
  ]);
});
