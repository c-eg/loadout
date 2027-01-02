import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { disconnectGitHub, useCoreSandbox } from "./testing/core-sandbox";
import { pdfToolsFiles, revisedPdfToolsFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/pdf-tools";

type Json = Record<string, unknown>;

async function changeHistory(change: (history: Json) => unknown) {
  const path = join(sandbox.dataDir, "update-history.json");
  const history = JSON.parse(await readFile(path, "utf8")) as Json;
  await writeFile(path, JSON.stringify(change(history)));
}

function reopen() {
  return sandbox.launchEngine(undefined, () => 0);
}

async function checkAnUpdate() {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revisedPdfToolsFiles });
  await reopen().checkForUpdates();
}

it.each<[string, (history: Json) => unknown]>([
  ["isn't an object", () => null],
  ["has no time", ({ lastCheckedAt: _at, ...rest }) => rest],
  ["has no revisions", ({ revisions: _revisions, ...rest }) => rest],
  [
    "has a damaged revision",
    (history) => ({
      ...history,
      revisions: [
        ...(history.revisions as unknown[]),
        ["forms", { installed: {}, result: { kind: "available" } }],
      ],
    }),
  ],
])("checks afresh if the saved history %s", async (_what, change) => {
  await checkAnUpdate();
  await changeHistory(change);
  const engine = reopen();
  expect(await engine.getUpdateCheckState()).toEqual({ kind: "idle" });
  expect((await engine.listLibrarySkills())[0]?.update).toBeUndefined();
  await engine.checkForUpdates();
  expect((await reopen().listLibrarySkills())[0]?.update?.kind).toBe(
    "available"
  );
});

it("keeps the updates it found if the rest of the saved history is damaged", async () => {
  await checkAnUpdate();
  await changeHistory((history) => ({
    ...history,
    finishedAt: "today",
    newest: [{ name: "pdf-tools" }],
    retry: "no",
    cooldownUntil: "later",
    interruption: { reason: "bored" },
  }));
  const engine = reopen();
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
  expect(await engine.getUpdateCheckState()).toEqual({ kind: "idle" });
});

it.each<[string, Json, boolean]>([
  ["nothing", {}, true],
  ["its progress", { progress: [{ name: "pdf-tools" }] }, true],
  ["how far it got", { checked: 2, total: 1 }, false],
])(
  "resumes an interrupted check if the history has a damaged record of %s",
  async (_what, damage, resumes) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const reconnect = disconnectGitHub(sandbox);
    await expect(reopen().checkForUpdates()).rejects.toThrow(
      /internet connection/
    );
    reconnect();
    await changeHistory((history) => ({
      ...history,
      interruption: { ...(history.interruption as Json), ...damage },
    }));
    const state = await reopen().getUpdateCheckState();
    expect(state.interruption?.reason).toBe(resumes ? "network" : undefined);
  }
);

async function saveCache(name: string, data: unknown) {
  await mkdir(sandbox.dataDir, { recursive: true });
  await writeFile(join(sandbox.dataDir, name), JSON.stringify(data));
}

it("still waits for GitHub if part of the saved allowance is damaged", async () => {
  await saveCache("github-allowance.json", [
    ["", { retryAt: 90_000, limit: "many", deferred: "yes" }],
    [5, null],
    ["", null],
    null,
  ]);
  expect(await reopen().getUpdateCheckState()).toMatchObject({
    kind: "waiting",
    reason: "github",
    retryAt: 90_000,
  });
});

const source = {
  repository,
  url: `https://github.com/${repository}`,
  path: "",
  branch: "main",
  commitSha: "installed",
  treeSha: "tree",
};
const alert = JSON.stringify(["pdf-tools", repository, "main", "", "known"]);

it.each([
  { saved: null, failuresLeft: 3, knows: false },
  { saved: { failures: -1, announced: [alert] }, failuresLeft: 3, knows: true },
  { saved: { failures: 2, announced: alert }, failuresLeft: 1, knows: false },
  {
    saved: { failures: 2, announced: [5, null, alert] },
    failuresLeft: 1,
    knows: true,
  },
])(
  "keeps what it can of damaged alerts ($saved)",
  async ({ saved, failuresLeft, knows }) => {
    await saveCache("scheduled-alerts.json", saved);
    const engine = reopen();

    for (let left = failuresLeft; left > 0; left--) {
      expect(
        await engine.recordCheckAlerts({
          trigger: "scheduled",
          result: { kind: "error", message: "Offline" },
          shown: false,
        })
      ).toEqual({ thirdFailure: left === 1, newlyAvailable: 0 });
    }

    async function find(availableCommitSha: string) {
      const { newlyAvailable } = await engine.recordCheckAlerts({
        trigger: "scheduled",
        result: {
          kind: "completed",
          checked: 1,
          applied: 0,
          available: 1,
          unavailable: 0,
          skills: [{ name: "pdf-tools", source, availableCommitSha }],
        },
        shown: true,
      });

      return newlyAvailable;
    }

    expect(await find("known")).toBe(knows ? 0 : 1);
    expect(await find("newer")).toBe(1);
  }
);

const searched = { repository, skillNames: ["pdf-tools", "charts"] };

it.each<[string, unknown]>([
  ["nothing", null],
  ["a repository without names", [{ repository }]],
  ["a damaged name", [{ repository, skillNames: ["pdf-tools", "../charts"] }]],
  ["another damaged repository", [searched, { repository: 5 }]],
])(
  "doesn't know what a repository offers if the last full searches hold %s",
  async (_what, saved) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await saveCache("full-searches.json", [searched]);
    expect((await reopen().getLibraryOverview()).fullSearches).toEqual([
      searched,
    ]);
    await saveCache("full-searches.json", saved);
    const engine = reopen();
    expect((await engine.getLibraryOverview()).fullSearches).toBeUndefined();
    await engine.previewSource(repository);
    expect((await reopen().getLibraryOverview()).fullSearches).toEqual([
      { repository, skillNames: ["pdf-tools"] },
    ]);
  }
);

it("doesn't know what a repository offers if the last full searches aren't JSON", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  await writeFile(join(sandbox.dataDir, "full-searches.json"), "[{");
  const { skills, fullSearches } = await reopen().getLibraryOverview();
  expect(skills).toHaveLength(1);
  expect(fullSearches).toBeUndefined();
});
