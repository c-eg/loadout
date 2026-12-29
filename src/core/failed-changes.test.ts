import { existsSync } from "node:fs";
import {
  open,
  readFile,
  // oxlint-disable-next-line no-restricted-imports -- Only read as the mock below.
  rename,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { messageOf } from "../shared/error-message";
import { useCoreSandbox } from "./testing/core-sandbox";
import { resetFsMocks } from "./testing/fs-mocks";
import { filesIn } from "./testing/folder-files";
import { gate } from "./testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "./testing/skill-fixtures";
import {
  modifiedCopies,
  repository,
  realFs,
  copyState,
} from "./testing/modified-copies";

vi.mock("node:fs/promises", async (importOriginal) => {
  const { mockFs } = await import("./testing/fs-mocks");

  return mockFs(await importOriginal());
});

afterEach(resetFsMocks);

const sandbox = useCoreSandbox();
const { claudeFolder, libraryFolder, installCopies, findRevision } =
  modifiedCopies(sandbox);

it("lets the rest catch up if a returning tool's drive can't keep one Skill", async () => {
  await sandbox.enableTargets("claude-code");
  await sandbox.installSkill(repository, pdfToolsFiles, ["claude-code"]);
  await sandbox.installSkill("acme/slides", namedSkillFiles("slides"), [
    "claude-code",
  ]);
  const away = await sandbox.hideAiTool("claude-code");
  const revised = { ...namedSkillFiles("slides"), "new.md": "new" };
  const slides = sandbox.github.publish("acme/slides", { files: revised });
  const engine = sandbox.launchEngine();
  const update = await findRevision(engine);
  await engine.updateSkills([
    update,
    { skillName: "slides", commitSha: slides.commitSha },
  ]);
  await away.restore();
  const { writeFile: write } = await realFs();
  vi.mocked(writeFile).mockImplementation(async (path, ...rest) => {
    if (String(path).includes(".pdf-tools.")) {
      throw Object.assign(new Error("EINVAL"), { code: "EINVAL" });
    }

    return write(path, ...rest);
  });

  // Twice, because it stays that way until something changes.
  for (let look = 0; look < 2; look++) {
    expect((await engine.getLibraryOverview()).outdated).toBe(true);
    expect(await copyState(engine, "claude-code")).toBe("synced");
    expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "slides"))
    ).toEqual(revised);
  }

  vi.mocked(writeFile).mockReset();
  expect(await copyState(engine, "claude-code")).toBe("synced");
  expect(await filesIn(claudeFolder())).toEqual(revisedPdfToolsFiles);
});

it("doesn't hold a version that failed against a newer one found meanwhile", async () => {
  // It is looked up last, so by then the check has its answer about pdf-tools.
  await sandbox.installSkill("acme/zines", namedSkillFiles("zines"), []);
  await installCopies();
  let now = Date.now();
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: false,
  });
  const update = await findRevision(engine);
  const placing = { reached: gate(), answer: gate() };
  const { writeFile: write } = await realFs();
  vi.mocked(writeFile).mockImplementation(async (path, ...rest) => {
    if (!String(path).includes(".pdf-tools.")) {
      return write(path, ...rest);
    }

    placing.reached.release();
    await placing.answer.waiting;
    throw Object.assign(new Error("EINVAL"), { code: "EINVAL" });
  });
  const updating = engine.updateSkills([update]).catch(messageOf);
  await placing.reached.waiting;
  const newer = sandbox.github.publish(repository, {
    files: { ...revisedPdfToolsFiles, "new.md": "new" },
  });
  now += 25 * 3_600_000;
  const requests = sandbox.github.branchRequests.length;
  const checking = engine.checkForUpdatesIfDue();
  await vi.waitFor(() =>
    expect(sandbox.github.branchRequests).toHaveLength(requests + 2)
  );
  placing.answer.release();
  expect(await updating).toContain("This drive can't keep every file in");
  await checking;
  expect((await engine.listLibrarySkills())[0]?.update).toMatchObject({
    kind: "available",
    commitSha: newer.commitSha,
  });
});

it("puts the Library's own copy back even if it can't delete the new one", async () => {
  await installCopies();
  const engine = sandbox.launchEngine();
  const update = await findRevision(engine);
  const { rename: move } = await realFs();
  let saving = false;
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === join(sandbox.dataDir, "library.json")) {
      saving = true;
      throw new Error("ENOSPC: no space left on device");
    }

    if (saving && dirname(String(from)).endsWith(".loadout-staging")) {
      throw new Error("EIO: i/o error");
    }

    return move(from, to);
  });
  await expect(engine.updateSkills([update])).rejects.toThrow(
    /^ENOSPC.*Recovery incomplete for .*\(EIO: i\/o error The new copy is still at .*\.loadout-staging\.\)$/
  );
  vi.mocked(rename).mockReset();
  expect(await filesIn(libraryFolder())).toEqual(pdfToolsFiles);
  expect(await filesIn(claudeFolder())).toEqual(pdfToolsFiles);
  await engine.updateSkills([update]);
  expect(await filesIn(claudeFolder())).toEqual(revisedPdfToolsFiles);
});

it.each(["can't be read", "was edited"])(
  "puts the Library's own copy back even if the new one %s by then",
  async (problem) => {
    await installCopies();
    const engine = sandbox.launchEngine();
    const update = await findRevision(engine);
    const { rename: move, open: openFile, writeFile: write } = await realFs();
    let saving = false;
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to !== join(sandbox.dataDir, "library.json")) {
        return move(from, to);
      }

      saving = true;

      if (problem === "was edited") {
        await write(join(libraryFolder(), "by-hand.md"), "mine");
      }

      throw new Error("ENOSPC: no space left on device");
    });
    vi.mocked(open).mockImplementation((path, ...rest) =>
      saving &&
      problem === "can't be read" &&
      String(path).includes(".loadout-staging")
        ? Promise.reject(new Error("EBUSY: resource busy or locked, open 'it'"))
        : openFile(path, ...rest)
    );
    await expect(engine.updateSkills([update])).rejects.toThrow(
      /^ENOSPC.*Recovery incomplete for .*The new copy is still at .*\.loadout-staging\.\)$/
    );
    vi.mocked(rename).mockReset();
    vi.mocked(open).mockReset();

    // It matches its record, so everything goes on working.
    for (const folder of [libraryFolder(), claudeFolder()]) {
      expect(await filesIn(folder)).toEqual(pdfToolsFiles);
    }

    await engine.updateSkills([update]);
    expect(await filesIn(libraryFolder())).toEqual(revisedPdfToolsFiles);
  }
);

it("can add a Skill again after a failure, even if its files changed meanwhile", async () => {
  sandbox.github.publish(repository, { files: pdfToolsFiles });
  const engine = sandbox.launchEngine();
  const { skills } = await engine.previewSource(repository);
  const request = { source: skills[0]!.source, targetIds: [] };
  const { rename: move } = await realFs();
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to !== join(sandbox.dataDir, "library.json")) {
      return move(from, to);
    }

    await writeFile(join(libraryFolder(), "stray.md"), "stray");
    throw new Error("ENOSPC: no space left on device");
  });
  await expect(engine.installSkills([request])).rejects.toThrow(
    /^ENOSPC.*The new copy is still at .*\.loadout-staging\.\)$/
  );
  vi.mocked(rename).mockReset();
  await engine.installSkills([request]);
  expect(await filesIn(libraryFolder())).toEqual(pdfToolsFiles);
});

it("puts everything back if the Library's record can't be understood by then", async () => {
  await sandbox.enableTargets("claude-code");
  const record = join(sandbox.dataDir, "library.json");
  const damaged = JSON.stringify({ skills: { unrelated: {} } });
  const { readFile: read, writeFile: write } = await realFs();
  vi.mocked(readFile).mockImplementation(async (path, options) => {
    if (path === record && existsSync(claudeFolder())) {
      await write(record, damaged);
    }

    return read(path, options);
  });
  await expect(
    sandbox.installSkill(repository, pdfToolsFiles, ["claude-code"])
  ).rejects.toThrow("library.json is damaged");
  expect(await read(record, "utf8")).toBe(damaged);

  for (const folder of [libraryFolder(), claudeFolder()]) {
    expect(existsSync(folder)).toBe(false);
  }
});

it("says what happened to files during automatic updates", async () => {
  await installCopies();
  const engine = sandbox.launchEngine();
  sandbox.github.publish(repository, { files: revisedPdfToolsFiles });
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  const { rename: move } = await realFs();
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === join(sandbox.dataDir, "library.json")) {
      throw new Error("ENOSPC: no space left on device");
    }

    if (to === claudeFolder() && String(from).endsWith(".loadout-displaced")) {
      throw new Error("EIO: i/o error");
    }

    return move(from, to);
  });
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow("ENOSPC");
  vi.mocked(rename).mockReset();
  expect((await engine.getLibraryOverview()).warnings).toEqual([
    expect.stringMatching(/Original preserved at .*\.loadout-displaced\.$/),
  ]);
});
