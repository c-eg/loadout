import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

async function cursorTarget() {
  const targets = await sandbox.launchEngine().listTargets();
  return targets.find(({ id }) => id === "cursor");
}

async function installThreeSkills() {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["claude-code"]);
  await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
  await sandbox.installSkill("studio/charts", namedSkillFiles("charts"), []);
}

describe("choosing which Skills a Target gets", () => {
  it("turns on every Skill in the Library, even while offline, and remembers the choice", async () => {
    await installThreeSkills();
    await sandbox.github.close();
    expect(await cursorTarget()).toMatchObject({
      managedSkillCount: 0,
    });
    expect(await cursorTarget()).not.toHaveProperty("skillChoice");

    const outcome = await sandbox
      .launchEngine()
      .chooseTargetSkills("cursor", { kind: "every" });

    expect(outcome).toEqual({
      turnedOn: ["charts", "pdf-tools", "slides"],
      leftAlone: [],
    });
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "charts",
      "pdf-tools",
      "slides",
    ]);
    expect(await cursorTarget()).toMatchObject({
      managedSkillCount: 3,
      skillChoice: { kind: "every" },
    });
  });

  it("turns on only the Skills from the chosen repositories and keeps what was already on", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    await engine.setSkillActiveInTarget({
      skillName: "charts",
      targetId: "cursor",
      active: true,
    });
    const choice = {
      kind: "repositories" as const,
      // GitHub ignores letter case in repository names.
      repositories: ["Acme/Slides"],
    };

    expect(await engine.chooseTargetSkills("cursor", choice)).toEqual({
      turnedOn: ["slides"],
      leftAlone: [],
    });

    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "charts",
      "slides",
    ]);
    expect(await cursorTarget()).toMatchObject({
      managedSkillCount: 2,
      skillChoice: choice,
    });
  });

  it("never turns a Skill off when the choice becomes narrower", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    await engine.chooseTargetSkills("cursor", { kind: "every" });

    expect(
      await engine.chooseTargetSkills("cursor", { kind: "picked" })
    ).toEqual({ turnedOn: [], leftAlone: [] });

    expect(await cursorTarget()).toMatchObject({
      managedSkillCount: 3,
      skillChoice: { kind: "picked" },
    });
  });

  it("leaves folders that are already in the way alone and turns on the rest", async () => {
    await installThreeSkills();
    const ownFiles = { "SKILL.md": "my own PDF Skill" };
    await sandbox.seedTargetFolder("cursor", "pdf-tools", ownFiles);
    await sandbox.seedTargetFolder("cursor", "slides", { "notes.md": "mine" });
    const engine = sandbox.launchEngine();

    const outcome = await engine.chooseTargetSkills("cursor", {
      kind: "every",
    });

    const target = { id: "cursor", name: "Cursor" };
    expect(outcome).toEqual({
      turnedOn: ["charts"],
      leftAlone: [
        {
          kind: "unmanaged-skill",
          skillName: "pdf-tools",
          target,
          version: await sandbox.versionOf("cursor", "pdf-tools"),
        },
        {
          kind: "blocked",
          explanation: expect.stringContaining("isn't a Skill"),
          skillName: "slides",
          target,
        },
      ],
    });
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      ownFiles
    );
    expect(await cursorTarget()).toMatchObject({
      managedSkillCount: 1,
      skillChoice: { kind: "every" },
    });
  });

  it("keeps the choice while Loadout isn't managing the Target", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    await engine.chooseTargetSkills("cursor", { kind: "every" });

    await engine.setTargetEnabled("cursor", false);
    await expect(
      engine.chooseTargetSkills("cursor", { kind: "picked" })
    ).rejects.toThrow("Loadout isn't managing Skills for Cursor.");
    await engine.setTargetEnabled("cursor", true);

    expect(await cursorTarget()).toMatchObject({
      enabled: true,
      skillChoice: { kind: "every" },
    });
  });

  it("turns nothing on and keeps the earlier choice when one Skill can't be copied", async () => {
    await installThreeSkills();
    await removePath(join(sandbox.dataDir, "library", "slides"));
    const engine = sandbox.launchEngine();
    const chooseEvery = () =>
      engine.chooseTargetSkills("cursor", { kind: "every" });
    const problem = "Loadout couldn't read slides in your Library";

    await expect(chooseEvery()).rejects.toThrow(problem);
    expect(await cursorTarget()).toMatchObject({ managedSkillCount: 0 });
    expect(await cursorTarget()).not.toHaveProperty("skillChoice");

    await engine.chooseTargetSkills("cursor", { kind: "picked" });
    await expect(chooseEvery()).rejects.toThrow(problem);
    expect(await cursorTarget()).toMatchObject({
      managedSkillCount: 0,
      skillChoice: { kind: "picked" },
    });
    await expect(readdir(sandbox.skillsFolderOf("cursor"))).rejects.toThrow(
      "ENOENT"
    );
  });

  it.each([
    { kind: "all" },
    { kind: "repositories" },
    { kind: "repositories", repositories: [7] },
    { kind: "repositories", repositories: [] },
    "every",
    null,
  ])("treats an unreadable saved choice as no choice: %j", async (skills) => {
    await sandbox.installAiTool("cursor");
    await mkdir(sandbox.dataDir, { recursive: true });
    await writeFile(
      join(sandbox.dataDir, "targets.json"),
      JSON.stringify({ builtInTargets: { cursor: { enabled: true, skills } } })
    );

    const target = await cursorTarget();

    expect(target).toMatchObject({ enabled: true });
    expect(target).not.toHaveProperty("skillChoice");
  });
});

describe("choosing what happens to Skills added later", () => {
  it("remembers the choice without turning anything on or off", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    await engine.setSkillActiveInTarget({
      skillName: "charts",
      targetId: "cursor",
      active: true,
    });
    const some = {
      kind: "repositories" as const,
      repositories: ["acme/slides"],
    };

    for (const choice of [{ kind: "every" as const }, some]) {
      await engine.saveSkillChoice("cursor", choice);

      expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
        "charts",
      ]);
      expect(await cursorTarget()).toMatchObject({
        managedSkillCount: 1,
        skillChoice: choice,
      });
    }
  });

  it("needs Loadout to manage the Target and a choice it can read back", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    await expect(
      engine.saveSkillChoice("cursor", {
        kind: "repositories",
        repositories: [],
      })
    ).rejects.toThrow("Invalid Skill choice.");
    await engine.setTargetEnabled("cursor", false);
    await expect(
      engine.saveSkillChoice("cursor", { kind: "every" })
    ).rejects.toThrow("Loadout isn't managing Skills for Cursor.");
    expect(await cursorTarget()).not.toHaveProperty("skillChoice");
  });
});

describe("undoing several Skills turned on together", () => {
  it("turns off exactly those Skills and puts the earlier choice back", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    await engine.chooseTargetSkills("cursor", {
      kind: "repositories",
      repositories: ["studio/charts"],
    });
    const { turnedOn } = await engine.chooseTargetSkills("cursor", {
      kind: "every",
    });

    expect(
      await engine.turnOffSkills({
        targetId: "cursor",
        skillNames: turnedOn,
        previousChoice: {
          kind: "repositories",
          repositories: ["studio/charts"],
        },
      })
    ).toEqual({ keptModifiedCopies: [] });

    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual(["charts"]);
    expect(await cursorTarget()).toMatchObject({
      managedSkillCount: 1,
      skillChoice: { kind: "repositories" },
    });
    await engine.turnOffSkills({
      targetId: "cursor",
      skillNames: ["charts"],
      previousChoice: null,
    });
    expect(await cursorTarget()).not.toHaveProperty("skillChoice");
  });

  it("keeps a copy edited since and leaves the choice alone unless asked", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    const { turnedOn } = await engine.chooseTargetSkills("cursor", {
      kind: "every",
    });
    await sandbox.seedTargetFolder("cursor", "slides", { "notes.md": "mine" });

    expect(
      await engine.turnOffSkills({ targetId: "cursor", skillNames: turnedOn })
    ).toEqual({ keptModifiedCopies: ["slides"] });

    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual(["slides"]);
    expect(await cursorTarget()).toMatchObject({
      managedSkillCount: 1,
      skillChoice: { kind: "every" },
    });
  });
});

describe("turning on several Skills in one Target", () => {
  it("asks about a folder link to a Skill and keeps the linked files when replacing it", async () => {
    await installThreeSkills();
    const linked = join(sandbox.rootDir, "my-skills", "pdf-tools");
    await mkdir(linked, { recursive: true });
    await writeFile(join(linked, "SKILL.md"), "my own PDF Skill");
    const placed = sandbox.skillFolderIn("cursor", "pdf-tools");
    await mkdir(sandbox.skillsFolderOf("cursor"), { recursive: true });
    await linkFolder(linked, placed);
    const engine = sandbox.launchEngine();
    const request = {
      targetId: "cursor" as const,
      skillNames: ["pdf-tools", "slides"],
    };

    expect(await engine.turnOnSkills(request)).toMatchObject({
      turnedOn: ["slides"],
      leftAlone: [{ kind: "unmanaged-skill", skillName: "pdf-tools" }],
    });
    const version = await sandbox.versionOf("cursor", "pdf-tools");
    // Files behind the link stay, so only where it leads matters.
    await writeFile(join(linked, "notes.md"), "written since");
    expect(
      await engine.turnOnSkills({
        ...request,
        replacing: [{ skillName: "pdf-tools", version }],
      })
    ).toEqual({ turnedOn: ["pdf-tools"], leftAlone: [] });

    expect(await filesIn(placed)).toEqual(pdfToolsFiles);
    expect(await readFile(join(linked, "SKILL.md"), "utf8")).toBe(
      "my own PDF Skill"
    );
  });

  it("replaces the Unmanaged Skills the user chose without changing the saved choice", async () => {
    await installThreeSkills();
    for (const name of ["pdf-tools", "slides"])
      await sandbox.seedTargetFolder("cursor", name, {
        "SKILL.md": "my own Skill",
      });
    const engine = sandbox.launchEngine();

    const slides = sandbox.skillFolderIn("cursor", "slides");
    const replacing = [
      {
        skillName: "pdf-tools",
        version: await sandbox.versionOf("cursor", "pdf-tools"),
      },
      {
        skillName: "slides",
        version: await sandbox.versionOf("cursor", "slides"),
      },
    ];
    await writeFile(join(slides, "notes.md"), "written since");

    // Slides changed after the user agreed, so it needs a new answer.
    expect(
      await engine.turnOnSkills({
        targetId: "cursor",
        skillNames: ["pdf-tools", "slides"],
        replacing,
      })
    ).toEqual({
      turnedOn: ["pdf-tools"],
      leftAlone: [
        {
          kind: "unmanaged-skill",
          skillName: "slides",
          target: { id: "cursor", name: "Cursor" },
          version: await sandbox.versionOf("cursor", "slides"),
        },
      ],
    });

    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
    expect(await filesIn(slides)).toEqual({
      "SKILL.md": "my own Skill",
      "notes.md": "written since",
    });
    expect(await cursorTarget()).not.toHaveProperty("skillChoice");
  });
});
