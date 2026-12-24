// oxlint-disable-next-line no-restricted-imports -- Only read as the mocks below.
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { CoreEngine } from "./api";
import { useCoreSandbox, type SandboxTargetId } from "./testing/core-sandbox";
import { filesIn, removePath } from "./testing/folder-files";
import { namedSkillFiles } from "./testing/skill-fixtures";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    rename: vi.fn<typeof fs.rename>(fs.rename),
    rm: vi.fn<typeof fs.rm>(fs.rm),
  };
});
afterEach(() => {
  vi.mocked(rename).mockReset();
  vi.mocked(rm).mockReset();
  vi.restoreAllMocks();
});

const sandbox = useCoreSandbox();
const names = ["alpha", "beta"];
const before = (name: string) => namedSkillFiles(name);
const after = (name: string) => ({ ...before(name), "new.md": "new" });
const manifest = () => join(sandbox.dataDir, "library.json");

function realFs() {
  return vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
}

function copyIn(targetId: SandboxTargetId, name: string) {
  return filesIn(sandbox.skillFolderIn(targetId, name));
}

async function updateBoth(engine: CoreEngine) {
  const updates = names.map((skillName) => ({
    skillName,
    commitSha: sandbox.github.publish(`acme/${skillName}`, {
      files: after(skillName),
    }).commitSha,
  }));
  await engine.checkForUpdates();
  await engine.updateSkills(updates);
}

// Both Skills are updated while these AI tools are away, so their copies are out
// of date once the tools are back.
async function comeBackOutOfDate(...targetIds: SandboxTargetId[]) {
  await sandbox.enableTargets(...targetIds);
  for (const name of names)
    await sandbox.installSkill(`acme/${name}`, before(name), targetIds);
  const away = [];
  for (const id of targetIds) away.push(await sandbox.hideAiTool(id));
  const engine = sandbox.launchEngine();
  await updateBoth(engine);
  for (const tool of away) await tool.restore();
  return engine;
}

it("doesn't let one locked copy hold up the others", async () => {
  const engine = await comeBackOutOfDate("cursor");
  const { rename: move } = await realFs();
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (from === sandbox.skillFolderIn("cursor", "alpha"))
      throw new Error("EPERM: operation not permitted, rename 'somewhere'");
    return move(from, to);
  });
  expect((await engine.getLibraryOverview()).outdated).toEqual([
    {
      skillNames: ["alpha"],
      target: { id: "cursor", name: "Cursor" },
      reason: "EPERM: operation not permitted",
    },
  ]);
  expect(await copyIn("cursor", "alpha")).toEqual(before("alpha"));
  expect(await copyIn("cursor", "beta")).toEqual(after("beta"));
  vi.mocked(rename).mockReset();
  expect(await engine.getLibraryOverview()).not.toHaveProperty("outdated");
  expect(await copyIn("cursor", "alpha")).toEqual(after("alpha"));
});

it("leaves a copy alone that is edited just then, without a word about it", async () => {
  const engine = await comeBackOutOfDate("cursor");
  const live = sandbox.skillFolderIn("cursor", "alpha");
  const { rename: move } = await realFs();
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (from === live)
      await sandbox.seedTargetFolder("cursor", "alpha", { "mine.md": "mine" });
    return move(from, to);
  });
  const overview = await engine.getLibraryOverview();
  expect(overview).not.toHaveProperty("outdated");
  expect(overview.skills).toMatchObject([
    { name: "alpha", activeTargets: [{ copy: "modified" }] },
    { name: "beta", activeTargets: [{ copy: "synced" }] },
  ]);
  expect(await copyIn("cursor", "alpha")).toEqual({
    ...before("alpha"),
    "mine.md": "mine",
  });
  expect(await copyIn("cursor", "beta")).toEqual(after("beta"));
});

it("doesn't hold up the Library for long over locked copies, or keep the others waiting", async () => {
  const engine = await comeBackOutOfDate("cursor");
  const { rename: move } = await realFs();
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (from !== sandbox.skillFolderIn("cursor", "alpha"))
      return move(from, to);
    now += 11_000;
    throw new Error("EPERM");
  });
  expect((await engine.getLibraryOverview()).outdated).toMatchObject([
    { skillNames: ["alpha"], reason: "EPERM" },
    {
      skillNames: ["beta"],
      reason: "other copies there took too long. It tries again later.",
    },
  ]);
  expect(await copyIn("cursor", "beta")).toEqual(before("beta"));

  // The locked one goes last this time.
  expect((await engine.getLibraryOverview()).outdated).toMatchObject([
    { skillNames: ["alpha"], reason: "EPERM" },
  ]);
  expect(await copyIn("cursor", "beta")).toEqual(after("beta"));
});

it("catches up on a slow drive too, however long that takes", async () => {
  const engine = await comeBackOutOfDate("cursor");
  const { rename: move } = await realFs();
  let now = Date.now();
  // Every look at the clock is much later.
  vi.spyOn(Date, "now").mockImplementation(() => (now += 60_000));
  vi.mocked(rename).mockImplementation(async (from, to) => {
    now += 60_000;
    return move(from, to);
  });
  expect(await engine.getLibraryOverview()).not.toHaveProperty("outdated");
  for (const name of names)
    expect(await copyIn("cursor", name)).toEqual(after(name));
});

it("doesn't record a copy that was put back as caught up", async () => {
  const engine = await comeBackOutOfDate("claude-code", "cursor");
  const { rename: move } = await realFs();
  let failed = 0;
  vi.mocked(rename).mockImplementation(async (from, to) => {
    // Both of the first tool's copies, but not the second one's.
    if (to === manifest() && failed++ < names.length)
      throw new Error("ENOSPC: no space left on device");
    return move(from, to);
  });
  expect((await engine.getLibraryOverview()).outdated).toMatchObject([
    { skillNames: names, target: { id: "claude-code" } },
  ]);
  for (const name of names) {
    expect(await copyIn("claude-code", name)).toEqual(before(name));
    expect(await copyIn("cursor", name)).toEqual(after(name));
  }

  for (const current of [sandbox.launchEngine(), engine]) {
    const { skills } = await current.getLibraryOverview();
    expect(skills).toMatchObject(
      names.map((name) => ({
        name,
        activeTargets: [{ copy: "synced" }, { copy: "synced" }],
      }))
    );
  }
  for (const name of names)
    expect(await copyIn("claude-code", name)).toEqual(after(name));
});

it("changes nothing in an AI tool that can't be turned on again", async () => {
  await sandbox.enableTargets("cursor");
  for (const name of names)
    await sandbox.installSkill(`acme/${name}`, before(name), ["cursor"]);
  const engine = sandbox.launchEngine();
  await engine.setTargetEnabled("cursor", false);
  await updateBoth(engine);
  await removePath(join(sandbox.dataDir, "library", "beta", "new.md"));
  await expect(engine.setTargetEnabled("cursor", true)).rejects.toThrow(
    "The Library copy of beta changed outside Loadout."
  );
  for (const name of names)
    expect(await copyIn("cursor", name)).toEqual(before(name));
});

it("goes on saying where an original is, even if Loadout can't clean up either", async () => {
  const engine = await comeBackOutOfDate("cursor");
  const { rename: move } = await realFs();
  const live = sandbox.skillFolderIn("cursor", "alpha");
  // The folder can't be written to any more, as soon as the copy is moved.
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === live) throw new Error("EACCES: permission denied");
    return move(from, to);
  });
  vi.mocked(rm).mockRejectedValue(new Error("EACCES: permission denied"));
  await engine.getLibraryOverview();
  vi.mocked(rename).mockReset();
  vi.mocked(rm).mockReset();
  for (let look = 0; look < 2; look++)
    expect((await engine.getLibraryOverview()).warnings).toEqual([
      expect.stringMatching(
        /^Loadout couldn't bring alpha up to date in Cursor\. .*Original preserved at .*\.loadout-displaced\. Could not clean up /
      ),
    ]);
});
