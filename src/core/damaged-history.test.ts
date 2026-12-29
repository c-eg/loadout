import { readFile, writeFile } from "node:fs/promises";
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
