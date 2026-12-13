import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import { useCoreSandbox } from "./testing/core-sandbox";
import {
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
} from "./testing/skill-fixtures";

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

async function updateWhileCursorIsDisabled() {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
  const engine = sandbox.launchEngine();
  await engine.setTargetEnabled("cursor", false);
  const { commitSha } = sandbox.github.publish(repository, {
    files: revised,
  });
  await engine.checkForUpdates();
  await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  const folder = sandbox.skillFolderIn("cursor", "pdf-tools");
  expect(await filesIn(folder)).toEqual(pdfToolsFiles);
  return folder;
}

describe("applying updates", () => {
  it("brings a re-enabled Target up to date from the Library after a restart, even offline", async () => {
    const folder = await updateWhileCursorIsDisabled();
    await sandbox.github.close();
    await sandbox.launchEngine().setTargetEnabled("cursor", true);
    expect(await filesIn(folder)).toEqual(revised);
    expect(
      await sandbox.launchEngine().checkTargetCopy({
        targetId: "cursor",
        skillName: "pdf-tools",
      })
    ).toBe("synced");
  });

  it("preserves a Modified copy when re-enabling a Target", async () => {
    const folder = await updateWhileCursorIsDisabled();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", { notes: "mine" });
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("cursor", true);
    expect(
      await engine.checkTargetCopy({
        targetId: "cursor",
        skillName: "pdf-tools",
      })
    ).toBe("modified");
    expect(await filesIn(folder)).toEqual({ ...pdfToolsFiles, notes: "mine" });
  });

  it("leaves a Missing copy for the user to restore when re-enabling a Target", async () => {
    const folder = await updateWhileCursorIsDisabled();
    await removePath(folder);
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("cursor", true);
    expect(
      await engine.checkTargetCopy({
        targetId: "cursor",
        skillName: "pdf-tools",
      })
    ).toBe("missing");
    await expect(lstat(folder)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("treats a linked copy as Modified when re-enabling a Target", async () => {
    const folder = await updateWhileCursorIsDisabled();
    await removePath(folder);
    const personal = await sandbox.seedTargetFolder(
      "claude-code",
      "personal",
      pdfToolsFiles
    );
    await linkFolder(personal, folder);
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("cursor", true);
    expect(
      await engine.checkTargetCopy({
        targetId: "cursor",
        skillName: "pdf-tools",
      })
    ).toBe("modified");
    expect((await lstat(folder)).isSymbolicLink()).toBe(true);
    expect(await filesIn(personal)).toEqual(pdfToolsFiles);
  });

  it("keeps the Target disabled if the Library copy cannot be verified", async () => {
    const folder = await updateWhileCursorIsDisabled();
    await removePath(join(sandbox.dataDir, "library", "pdf-tools", "new.txt"));
    const engine = sandbox.launchEngine();
    await expect(engine.setTargetEnabled("cursor", true)).rejects.toThrow(
      /Library copy of pdf-tools/
    );
    const targets = await sandbox.launchEngine().listTargets();
    expect(targets.find((target) => target.id === "cursor")?.enabled).toBe(
      false
    );
    expect(await filesIn(folder)).toEqual(pdfToolsFiles);
  });

  it("leaves the reviewed revision unapplied if its folder disappeared in the meantime", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(
      repository,
      { "tools/SKILL.md": pdfToolsSkill },
      ["cursor"]
    );
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish(repository, {
      files: { "tools/SKILL.md": revised["SKILL.md"] },
    });
    await engine.checkForUpdates();
    sandbox.github.publish(repository, {
      files: { "moved/SKILL.md": revised["SKILL.md"] },
    });
    await expect(
      engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
    ).rejects.toThrow(/no folder/);
    expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe(
      "unavailable"
    );
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      { "SKILL.md": pdfToolsSkill }
    );
  });
  it("pauses updates when a Skills Folder links into the Library", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    await engine.checkForUpdates();
    const folder = sandbox.skillsFolderOf("cursor");
    await removePath(folder);
    await linkFolder(join(sandbox.dataDir, "library"), folder);
    await sandbox.seedTargetFolder("cursor", "pdf-tools", { local: "mine" });
    await expect(
      engine.updateSkills([
        {
          skillName: "pdf-tools",
          commitSha,
          modifiedCopies: { cursor: "skip" },
        },
      ])
    ).rejects.toThrow(/overlaps.*data folder/);
    expect(
      (await engine.listTargets()).find((target) => target.id === "cursor")
        ?.pause
    ).toBeDefined();
    expect(await filesIn(join(folder, "pdf-tools"))).toEqual({
      ...pdfToolsFiles,
      local: "mine",
    });
  });
  it("treats a folder link as Modified and never follows it when overwriting", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    await engine.checkForUpdates();
    const copy = sandbox.skillFolderIn("cursor", "pdf-tools");
    const linked = await sandbox.seedTargetFolder(
      "claude-code",
      "personal",
      pdfToolsFiles
    );
    await removePath(copy);
    await linkFolder(linked, copy);
    const request = { skillName: "pdf-tools", commitSha };
    await expect(engine.updateSkills([request])).rejects.toThrow(
      /changes made outside/
    );
    expect((await lstat(copy)).isSymbolicLink()).toBe(true);
    await engine.updateSkills([
      { ...request, modifiedCopies: { cursor: "overwrite" } },
    ]);
    expect((await lstat(copy)).isSymbolicLink()).toBe(false);
    expect(await filesIn(copy)).toEqual(revised);
    expect(await filesIn(linked)).toEqual(pdfToolsFiles);
  });

  it.each(["private", "changed name"])(
    "reports a Source that became %s during review without applying it",
    async (problem) => {
      await sandbox.enableTargets("cursor");
      await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
      const engine = sandbox.launchEngine();
      const { commitSha } = sandbox.github.publish(repository, {
        files:
          problem === "private"
            ? revised
            : { "SKILL.md": files["other/SKILL.md"] },
      });
      await engine.checkForUpdates();
      if (problem === "private")
        sandbox.github.publish(repository, { private: true, files: revised });
      await expect(
        engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
      ).rejects.toThrow(problem === "private" ? /access/ : /now declares/);
      expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe(
        "unavailable"
      );
      expect(
        await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
      ).toEqual(pdfToolsFiles);
      expect(
        await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))
      ).toEqual(pdfToolsFiles);
    }
  );
  it("requires a decision for each Modified copy and applies Update All only after those decisions", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    await sandbox.installSkill(repository, pdfToolsFiles, [
      "cursor",
      "claude-code",
    ]);
    await sandbox.installSkill(
      "z/other",
      { "SKILL.md": files["other/SKILL.md"] },
      []
    );
    const engine = sandbox.launchEngine();
    const pdf = sandbox.github.publish(repository, { files: revised });
    const other = sandbox.github.publish("z/other", {
      files: { "SKILL.md": files["other/SKILL.md"], guide: "updated" },
    });
    await engine.checkForUpdates();
    const { cursor, claude } = await sandbox.modifyBothCopies("pdf-tools");
    const first = { skillName: "other", commitSha: other.commitSha };
    const second = { skillName: "pdf-tools", commitSha: pdf.commitSha };
    await expect(engine.updateSkills([first, second])).rejects.toThrow(
      /changes made outside/
    );
    expect(await filesIn(join(sandbox.dataDir, "library", "other"))).toEqual({
      "SKILL.md": files["other/SKILL.md"],
    });
    expect(await filesIn(claude)).toEqual({
      ...pdfToolsFiles,
      local: "also mine",
    });
    await engine.updateSkills([
      first,
      {
        ...second,
        modifiedCopies: { cursor: "skip", "claude-code": "overwrite" },
      },
    ]);
    expect(await filesIn(claude)).toEqual(revised);
    expect(await filesIn(cursor)).toEqual({ ...pdfToolsFiles, local: "mine" });
    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { source: { commitSha: other.commitSha } },
      {
        source: { commitSha: pdf.commitSha },
        activeTargets: [{ copy: "synced" }, { copy: "modified" }],
      },
    ]);
  });
  it("replaces the Library and enabled copies with the reviewed revision and records their new hashes", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    await sandbox.installSkill(repository, pdfToolsFiles, [
      "cursor",
      "claude-code",
    ]);
    const engine = sandbox.launchEngine();
    const { commitSha, treeSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    await engine.checkForUpdates();
    await engine.setTargetEnabled("cursor", false);
    sandbox.github.publish(repository, {
      files: { ...revised, later: "unreviewed" },
    });
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    const restarted = sandbox.launchEngine();
    expect(await restarted.listLibrarySkills()).toMatchObject([
      {
        description: "Updated instructions.",
        source: { commitSha, treeSha },
        activeTargets: [
          { id: "claude-code", copy: "synced" },
          { id: "cursor", copy: "not-checked" },
        ],
      },
    ]);
    expect((await engine.listLibrarySkills())[0]?.update).toBeUndefined();
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(revised);
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(revised);
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });
});

describe("manual update checks", () => {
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
      if (failure === "offline") await sandbox.github.close();
      if (failure === "rate limit") sandbox.github.simulateRateLimit();
      if (failure === "HTTP 429")
        sandbox.account.request = async () =>
          new Response(null, { status: 429 });
      const engine = sandbox.launchEngine();
      const reason =
        failure === "offline" ? /internet connection/i : /rate limit/i;
      await expect(engine.checkForUpdates()).rejects.toThrow(reason);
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
  it("revalidates a shared branch once and keeps only the changed folder flagged on a 304", async () => {
    const engine = sandbox.launchEngine();
    const installed = sandbox.github.publish(repository, { files });
    const { skills } = await engine.previewSource(repository);
    await engine.installSkills(
      skills.map(({ source }) => ({ source, targetIds: [] }))
    );
    const next = sandbox.github.publish(repository, {
      files: { ...files, "01/pdf/guide.txt": "new" },
    });
    await engine.checkForUpdates();
    await engine.checkForUpdates();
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
