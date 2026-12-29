import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CoreEngine } from "./api";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

const pdfToolsCopy = {
  skillName: "pdf-tools",
  targetId: "claude-code",
} as const;
const slidesCopy = { skillName: "slides", targetId: "claude-code" } as const;

const changes: Record<string, (engine: CoreEngine) => Promise<unknown>> = {
  "turn a Skill on": (engine) =>
    engine.setSkillActiveInTarget({ ...slidesCopy, active: true }),
  "turn a Skill off": (engine) =>
    engine.setSkillActiveInTarget({ ...pdfToolsCopy, active: false }),
  "put a Missing copy back": (engine) =>
    engine.setSkillActiveInTarget({ ...pdfToolsCopy, active: true }),
  "replace a Modified copy": (engine) =>
    engine.restoreTargetCopy({ ...pdfToolsCopy, agreedVersion: "any version" }),
  "stop managing a copy": (engine) =>
    engine.stopManagingTargetCopy(pdfToolsCopy),
  "remove a Skill from the Library": (engine) =>
    engine.removeSkillFromLibrary("pdf-tools"),
  "clean up a Target": (engine) =>
    engine.removeManagedSkillsFromTarget({ targetId: "claude-code" }),
  "install a Skill": async (engine) => {
    sandbox.github.publish("acme/charts", { files: namedSkillFiles("charts") });
    const { source } = await previewOnlySkill(engine, "acme/charts");

    return engine.installSkills([{ source, targetIds: ["claude-code"] }]);
  },
  "save a GitHub CLI connection": (engine) => engine.connectGitHub(),
};

const linkedFolders = {
  "the data folder": () => sandbox.dataDir,
  "the Library inside it": () => join(sandbox.dataDir, "library"),
  "a folder that contains it": () => sandbox.rootDir,
};

describe.each(Object.entries(linkedFolders))(
  "while another Skills Folder is linked to %s",
  (_, linkedFolder) => {
    it.each(Object.entries(changes))("refuses to %s", async (name, change) => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
        "claude-code",
      ]);
      await sandbox.installSkill("acme/slides", slidesFiles, []);

      if (name === "put a Missing copy back") {
        await removePath(sandbox.skillFolderIn("claude-code", "pdf-tools"));
      }

      await sandbox.installAiTool("cursor");
      await linkFolder(linkedFolder(), sandbox.skillsFolderOf("cursor"));
      const before = await filesIn(sandbox.rootDir);

      await expect(change(sandbox.launchEngine())).rejects.toThrow(
        /overlaps.*data folder/
      );

      expect(await filesIn(sandbox.rootDir)).toEqual(before);
    });
  }
);
