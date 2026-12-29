import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { filesIn } from "./testing/folder-files";
import {
  disconnectGitHub,
  previewOnlySkill,
  useCoreSandbox,
} from "./testing/core-sandbox";
import { gate } from "./testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  skillMarkdown,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = { ...pdfToolsFiles, guide: "new" };
const hour = 3_600_000;
const minute = 60_000;

it("only calls the Library up to date while a check covers every Skill in it", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;

  function launch() {
    return sandbox.launchEngine(undefined, () => now);
  }

  async function upToDate(engine = launch()) {
    return !!(await engine.getLibraryOverview()).upToDate;
  }

  expect(await upToDate()).toBe(false);
  const engine = launch();
  await engine.checkForUpdates();
  expect(await upToDate(engine)).toBe(true);
  expect(await upToDate()).toBe(true);

  // Nobody has checked the new one yet.
  const slides = {
    "SKILL.md": skillMarkdown("name: slides\ndescription: Make slides."),
  };
  await sandbox.installSkill("acme/slides", slides, []);
  expect(await upToDate(engine)).toBe(false);
  expect(await upToDate()).toBe(false);
  now += minute;
  const reopened = launch();
  await reopened.checkForUpdates();
  expect(await upToDate(reopened)).toBe(true);

  // Installing exactly what a check found keeps that true, even later.
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  now += minute;
  await reopened.checkForUpdates();
  expect(await upToDate(reopened)).toBe(false);
  await reopened.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect(await upToDate(reopened)).toBe(true);
  expect(await upToDate()).toBe(true);

  // The same revision can be out of date by the time it is added again.
  const { source } = await previewOnlySkill(reopened, "acme/slides");
  await reopened.removeSkillFromLibrary("slides");
  expect(await upToDate(reopened)).toBe(true);
  const newerSlides = { ...slides, "new.md": "new" };
  const newer = sandbox.github.publish("acme/slides", { files: newerSlides });
  await reopened.installSkills([{ source, targetIds: [] }]);
  expect(await upToDate(reopened)).toBe(false);
  expect(await upToDate()).toBe(false);
  now += minute;
  await reopened.checkForUpdates();
  await reopened.updateSkills([
    { skillName: "slides", commitSha: newer.commitSha },
  ]);
  expect(await upToDate(reopened)).toBe(true);

  // A check that fails, or can't reach any of them, leaves nobody sure.
  sandbox.github.publish(repository, { files: revised, private: true });
  sandbox.github.publish("acme/slides", { files: newerSlides, private: true });
  now += minute;
  await reopened.checkForUpdates();
  expect(await upToDate(reopened)).toBe(false);
  expect(await upToDate()).toBe(false);
  sandbox.github.publish(repository, { files: revised });
  sandbox.github.publish("acme/slides", { files: newerSlides });
  now += minute;
  await reopened.checkForUpdates();
  expect(await upToDate(reopened)).toBe(true);
  const reconnect = disconnectGitHub(sandbox);
  now += minute;
  const offline = launch();
  expect(await upToDate(offline)).toBe(true);
  await expect(offline.checkForUpdates()).rejects.toThrow(/connection/);
  reconnect();
  expect(await upToDate(offline)).toBe(false);
  expect(await upToDate()).toBe(false);
});

it.each([
  // Trying again looks at it again.
  { problem: "was interrupted", update: "available" },
  { problem: "is still running", update: undefined },
  { problem: "couldn't be saved", update: undefined },
])(
  "never counts a Skill as checked once it is added again, if the check $problem",
  async ({ problem, update }) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", namedSkillFiles("slides"), []);
    // The other Skill's Source answers last.
    const reached = gate();
    const answer = gate();
    let offline = problem === "was interrupted";
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (!url.includes("acme/slides/branches/")) {
        return request(url, init);
      }

      if (offline) {
        throw new Error("Offline");
      }

      reached.release();
      await answer.waiting;

      return request(url, init);
    };
    let now = 0;

    function launch() {
      return sandbox.launchEngine(undefined, () => now);
    }

    const engine = launch();
    const { source } = await previewOnlySkill(engine, repository);
    const history = join(sandbox.dataDir, "update-history.json");

    async function addAgain() {
      await engine.removeSkillFromLibrary("pdf-tools");
      sandbox.github.publish(repository, { files: revised });
      await engine.installSkills([{ source, targetIds: [] }]);
    }

    const check = engine.checkForUpdates().then(
      () => "finished",
      () => "interrupted"
    );

    if (problem === "is still running") {
      await reached.waiting;
      await addAgain();
    }

    answer.release();
    expect(await check).toBe(offline ? "interrupted" : "finished");

    if (problem !== "is still running") {
      const saved = await readFile(history, "utf8");
      await addAgain();

      if (problem === "couldn't be saved") {
        await writeFile(history, saved);
      }
    }

    if (offline) {
      offline = false;
      now += minute;
      await engine.checkForUpdates();
    }

    for (const current of [engine, launch()]) {
      const overview = await current.getLibraryOverview();
      expect(overview).not.toHaveProperty("upToDate");
      expect(overview.skills[0]?.update?.kind).toBe(update);
    }
  }
);

it("goes by a check that has answered since, if an update found its Source missing", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  const reached = gate();
  const answer = gate();
  let missing = false;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (!missing || !url.includes("/branches/")) {
      return request(url, init);
    }

    missing = false;
    reached.release();
    await answer.waiting;

    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  let now = 0;
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.checkForUpdates();
  missing = true;
  const updating = engine
    .updateSkills([{ skillName: "pdf-tools", commitSha }])
    .then(
      () => "updated",
      () => "failed"
    );
  await reached.waiting;
  now += 24 * hour;
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({ available: 1 });
  answer.release();
  expect(await updating).toBe("failed");
  expect((await engine.listLibrarySkills())[0]?.update).toMatchObject({
    kind: "available",
    commitSha,
  });
});

it("keeps warnings across restart but retries when every Source was unavailable", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised, private: true });
  let now = 0;
  expect(
    await sandbox.launchEngine(undefined, () => now).checkForUpdatesIfDue()
  ).toMatchObject({
    kind: "completed",
    checked: 0,
    unavailable: 1,
    available: 0,
    applied: 0,
    skills: [
      {
        name: "pdf-tools",
        unavailableReason: expect.stringMatching(/repository/i),
      },
    ],
  });
  now += minute;
  const reopened = sandbox.launchEngine(undefined, () => now);
  expect((await reopened.listLibrarySkills())[0]?.update?.kind).toBe(
    "unavailable"
  );
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
  sandbox.github.publish(repository, { files: revised });
  now = 15 * minute;
  expect((await reopened.checkForUpdatesIfDue()).kind).toBe("completed");
  expect((await reopened.listLibrarySkills())[0]?.update?.kind).toBe(
    "available"
  );
});

it("keeps a manual check fresh and its update actionable after a restart", async () => {
  const installed = await sandbox.installSkill(repository, pdfToolsFiles, []);
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  await sandbox.launchEngine(undefined, () => 0).checkForUpdates();
  const requests = sandbox.github.branchRequests.length;
  const reopened = sandbox.launchEngine(undefined, () => 30_000);
  await reopened.checkForUpdatesIfDue();
  expect(sandbox.github.branchRequests).toHaveLength(requests);
  expect((await reopened.listLibrarySkills())[0]?.update).toMatchObject({
    kind: "available",
    commitSha,
  });
  await reopened.openSkillChanges("pdf-tools", commitSha);
  expect(sandbox.openedUrls).toEqual([
    `https://github.com/acme/tools/compare/${installed.source.commitSha}...${commitSha}`,
  ]);
  await reopened.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect(await reopened.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    revised
  );
  expect(
    (await sandbox.launchEngine().listLibrarySkills())[0]?.update
  ).toBeUndefined();
});
