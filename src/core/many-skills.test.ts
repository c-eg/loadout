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

const everySkill = {
  targetId: "cursor" as const,
  skillNames: ["charts", "pdf-tools", "slides"],
};

async function onInCursor() {
  return (await sandbox.launchEngine().listLibrarySkills())
    .filter(({ activeTargets }) =>
      activeTargets.some(({ id }) => id === "cursor")
    )
    .map(({ name }) => name);
}

async function installThreeSkills() {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["claude-code"]);
  await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
  await sandbox.installSkill("studio/charts", namedSkillFiles("charts"), []);
}

describe("turning on several Skills in one Target", () => {
  it("places them all, even while offline, and leaves the rest off", async () => {
    await installThreeSkills();
    await sandbox.github.close();

    expect(
      await sandbox.launchEngine().turnOnSkills({
        targetId: "cursor",
        skillNames: ["pdf-tools", "slides", "slides"],
      })
    ).toEqual({ turnedOn: ["pdf-tools", "slides"], leftAlone: [] });

    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "pdf-tools",
      "slides",
    ]);
    expect(await onInCursor()).toEqual(["pdf-tools", "slides"]);
  });

  it("leaves folders that are already in the way alone and turns on the rest", async () => {
    await installThreeSkills();
    const ownFiles = { "SKILL.md": "my own PDF Skill" };
    await sandbox.seedTargetFolder("cursor", "pdf-tools", ownFiles);
    await sandbox.seedTargetFolder("cursor", "slides", { "notes.md": "mine" });

    const outcome = await sandbox.launchEngine().turnOnSkills(everySkill);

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
    expect(await onInCursor()).toEqual(["charts"]);
  });

  it("turns nothing on when one Skill can't be copied", async () => {
    await installThreeSkills();
    await removePath(join(sandbox.dataDir, "library", "slides"));

    await expect(
      sandbox.launchEngine().turnOnSkills(everySkill)
    ).rejects.toThrow("Loadout couldn't read slides in your Library");

    expect(await onInCursor()).toEqual([]);
    await expect(readdir(sandbox.skillsFolderOf("cursor"))).rejects.toThrow(
      "ENOENT"
    );
  });

  it("needs Loadout to manage the Target", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    await engine.setTargetEnabled("cursor", false);
    await expect(engine.turnOnSkills(everySkill)).rejects.toThrow(
      "Loadout isn't managing Skills for Cursor."
    );
  });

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

  it("replaces only the Unmanaged Skills the user agreed to", async () => {
    await installThreeSkills();

    for (const name of ["pdf-tools", "slides"]) {
      await sandbox.seedTargetFolder("cursor", name, {
        "SKILL.md": "my own Skill",
      });
    }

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
  });
});

describe("turning off several Skills in one Target", () => {
  it("turns off exactly those and keeps a copy edited since", async () => {
    await installThreeSkills();
    const engine = sandbox.launchEngine();
    await engine.turnOnSkills(everySkill);
    await sandbox.seedTargetFolder("cursor", "slides", { "notes.md": "mine" });

    expect(
      await engine.turnOffSkills({
        targetId: "cursor",
        skillNames: ["pdf-tools", "slides"],
      })
    ).toEqual({ keptModifiedCopies: ["slides"] });

    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "charts",
      "slides",
    ]);
    expect(await onInCursor()).toEqual(["charts", "slides"]);
  });
});
