import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UpdateCheckError } from "./api";
import { SourceNetworkError } from "./index";
import { filesIn } from "./testing/folder-files";
import { gate } from "./testing/gate";
import { disconnectGitHub, useCoreSandbox } from "./testing/core-sandbox";
import { realFs } from "./testing/modified-copies";
import { resetFsMocks } from "./testing/fs-mocks";
import {
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
} from "./testing/skill-fixtures";

vi.mock("node:fs/promises", async (importOriginal) => {
  const { mockFs } = await import("./testing/fs-mocks");

  return mockFs(await importOriginal());
});

afterEach(resetFsMocks);

const sandbox = useCoreSandbox();
const repository = "acme/tools";

const revised = {
  "SKILL.md": skillMarkdown(
    "name: pdf-tools\ndescription: Updated instructions."
  ),
  "new.txt": "new",
};

const files = {
  "01/pdf/SKILL.md": pdfToolsSkill,
  "other/SKILL.md": skillMarkdown("name: other\ndescription: Another Skill."),
};

describe("manual update checks", () => {
  it("retains a failed attempt when the Skill is removed during the next lookup", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill(
      "z/last",
      {
        "SKILL.md": skillMarkdown("name: zed\ndescription: Last."),
      },
      []
    );
    sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
    const { request } = sandbox.account;
    const started = gate();
    const pending = gate();
    sandbox.account.request = async (url, init) => {
      if (url.includes("/z/last/branches/")) {
        started.release();
        await pending.waiting;
      }

      return request(url, init);
    };
    const engine = sandbox.launchEngine();
    const checking = engine.checkForUpdates();
    await started.waiting;
    await engine.removeSkillFromLibrary("pdf-tools");
    pending.release();
    expect(await checking).toMatchObject({
      kind: "completed",
      checked: 1,
      unavailable: 1,
      skills: [
        {
          name: "pdf-tools",
          unavailableReason: expect.stringMatching(/repository/i),
        },
        { name: "zed" },
      ],
    });
    expect(await engine.listLibrarySkills()).toMatchObject([{ name: "zed" }]);
  });
  it("keeps completed results when GitHub rate limits a later check", async () => {
    await sandbox.installSkill(
      repository,
      { "tools/SKILL.md": pdfToolsSkill },
      []
    );
    await sandbox.installSkill(
      "z/last",
      { "SKILL.md": skillMarkdown("name: zed\ndescription: Last.") },
      []
    );
    sandbox.github.publish(repository, { files: pdfToolsFiles });
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) =>
      url.includes("/z/last/")
        ? new Response(null, { status: 429 })
        : request(url, init);
    const engine = sandbox.launchEngine();
    await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
    expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe(
      "unavailable"
    );
  });
  it("discards a delayed check after a same-name Skill is installed from another Source", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    const { request } = sandbox.account;
    let start!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    sandbox.account.request = async (url, init) => {
      if (url.includes("/acme/tools/branches/")) {
        start();
        await waiting;
      }

      return request(url, init);
    };
    const engine = sandbox.launchEngine();
    const checking = engine.checkForUpdates();
    await started;
    await engine.removeSkillFromLibrary("pdf-tools");
    await sandbox.installSkill("acme/replacement", pdfToolsFiles, []);
    release();
    await checking;
    expect((await engine.listLibrarySkills())[0]?.update).toBeUndefined();
    await expect(
      engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
    ).rejects.toThrow(/check for updates/i);
  });
  it.each(["offline", "rate limit", "HTTP 429"])(
    "keeps local operations available during %s",
    async (failure) => {
      await sandbox.enableTargets("cursor");
      await sandbox.installSkill(repository, pdfToolsFiles, []);

      if (failure === "offline") {
        await sandbox.github.close();
      }

      if (failure === "rate limit") {
        sandbox.github.simulateRateLimit();
      }

      if (failure === "HTTP 429") {
        sandbox.account.request = async () =>
          new Response(null, { status: 429 });
      }

      const engine = sandbox.launchEngine();
      const reason =
        failure === "offline" ? /internet connection/i : /rate limit/i;
      const check = engine.checkForUpdates();
      await expect(check).rejects.toThrow(reason);
      const { cause, state } = await check.then(
        () => expect.fail("The check finished."),
        (error: UpdateCheckError) => error
      );
      expect(cause instanceof SourceNetworkError).toBe(failure === "offline");
      expect(state).toEqual(await engine.getUpdateCheckState());
      await expect(engine.previewSource(repository)).rejects.toThrow(reason);
      await engine.setSkillActiveInTarget({
        skillName: "pdf-tools",
        targetId: "cursor",
        active: true,
      });
      expect(
        await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))
      ).toEqual(pdfToolsFiles);
      expect((await engine.listLibrarySkills())[0]?.update).toBeUndefined();
    }
  );
  it.each([
    "folder",
    "entry point",
    "private repository",
    "renamed repository",
  ])(
    "keeps local files and checks other Sources after losing a %s",
    async (loss) => {
      await sandbox.enableTargets("cursor");
      const original = { "01/pdf/SKILL.md": pdfToolsSkill };
      await sandbox.installSkill(repository, original, ["cursor"]);
      await sandbox.installSkill(
        "z/other",
        { "SKILL.md": files["other/SKILL.md"] },
        []
      );
      sandbox.github.publish("z/other", {
        files: { "SKILL.md": files["other/SKILL.md"], new: "yes" },
      });
      sandbox.github.publish(repository, {
        files:
          loss === "folder"
            ? { "moved/SKILL.md": pdfToolsSkill }
            : { "01/pdf/readme": "gone" },
        private: loss === "private repository",
      });

      if (loss === "renamed repository") {
        const { request } = sandbox.account;
        sandbox.account.request = (url, init) =>
          url.includes("/acme/tools/")
            ? Promise.resolve(
                Response.redirect(
                  "https://api.github.com/repos/z/other/branches/main",
                  301
                )
              )
            : request(url, init);
      }

      const engine = sandbox.launchEngine();
      await engine.checkForUpdates();
      const [other, pdf] = await engine.listLibrarySkills();
      expect(pdf?.update).toMatchObject({
        kind: "unavailable",
        reason: expect.stringMatching(
          loss.includes("repository") ? /repository/i : /01\/pdf/
        ),
      });
      expect(other?.update?.kind).toBe("available");

      for (const folder of [
        join(sandbox.dataDir, "library", "pdf-tools"),
        sandbox.skillFolderIn("cursor", "pdf-tools"),
      ]) {
        expect(await filesIn(folder)).toEqual({ "SKILL.md": pdfToolsSkill });
      }
    }
  );
  it("still skips a check while waiting if it can't tell how far the last one got", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    await expect(engine.checkForUpdates()).rejects.toThrow(/internet/);
    const { readFile: read } = await realFs();
    let reads = 0;
    vi.mocked(readFile).mockImplementation(async (path, options) => {
      if (path === join(sandbox.dataDir, "library.json") && ++reads > 1) {
        throw new Error("EBUSY: resource busy or locked");
      }

      return read(path, options);
    });
    expect(await engine.checkForUpdatesIfDue()).toEqual({
      kind: "skipped",
      reason: "waiting",
    });
  });

  it("revalidates a shared branch once and keeps only the changed folder flagged on a 304", async () => {
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    const installed = sandbox.github.publish(repository, { files });
    const { skills } = await engine.previewSource(repository);
    await engine.installSkills(
      skills.map(({ source }) => ({ source, targetIds: [] }))
    );
    const next = sandbox.github.publish(repository, {
      files: { ...files, "01/pdf/guide.txt": "new" },
    });

    for (let pass = 0; pass < 2; pass++) {
      expect(await engine.checkForUpdates()).toMatchObject({
        kind: "completed",
        checked: 2,
        available: 1,
        applied: 0,
        unavailable: 0,
      });
      now += 60_000;
    }

    expect(sandbox.github.branchRequests).toEqual([
      { status: 200 },
      { ifNoneMatch: `W/"${installed.commitSha}"`, status: 200 },
      { ifNoneMatch: `W/"${next.commitSha}"`, status: 304 },
    ]);
    const [other, pdf] = await engine.listLibrarySkills();
    expect(other?.update).toBeUndefined();
    expect(pdf?.update).toEqual({
      kind: "available",
      commitSha: next.commitSha,
      compareUrl: `https://github.com/acme/tools/compare/${installed.commitSha}...${next.commitSha}`,
    });
  });
});
