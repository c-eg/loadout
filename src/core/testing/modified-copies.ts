import {
  mkdir,
  // oxlint-disable-next-line no-restricted-imports -- Only read as the mock below.
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { vi } from "vitest";
import type { CoreEngine, SkillUpdateRequest } from "../api";
import type { CoreSandbox, SandboxTargetId } from "./core-sandbox";
import { linkFolder } from "./folder-files";
import { pdfToolsFiles, revisedPdfToolsFiles } from "./skill-fixtures";

export const repository = "acme/pdf-tools";

export const claudeCopy = {
  skillName: "pdf-tools",
  targetId: "claude-code",
} as const;

export const localChange = { "notes.md": "mine" };

export function realFs() {
  return vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
}

export async function copyState(engine: CoreEngine, targetId: SandboxTargetId) {
  const [skill] = await engine.listLibrarySkills();

  return skill?.activeTargets.find(({ id }) => id === targetId)?.copy;
}

export const templates = { "templates/invoice.md": "mine" };

export const lateSaves = [
  "a new file",
  "a new file in another folder",
  "a file saved by replacing it",
  "a file saved by a program that had it open",
] as const;

/** Sets up pdf-tools copies and simulates saves during deletion. */
export function modifiedCopies(sandbox: CoreSandbox) {
  function claudeFolder() {
    return sandbox.skillFolderIn("claude-code", "pdf-tools");
  }

  function libraryFolder() {
    return join(sandbox.dataDir, "library", "pdf-tools");
  }

  async function installCopies({
    modifiedIn = [],
  }: { modifiedIn?: SandboxTargetId[] } = {}) {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);

    for (const targetId of modifiedIn) {
      await sandbox.seedTargetFolder(targetId, "pdf-tools", localChange);
    }
  }

  async function findRevision(engine: CoreEngine) {
    const { commitSha } = sandbox.github.publish(repository, {
      files: revisedPdfToolsFiles,
    });
    await engine.checkForUpdates();

    return { skillName: "pdf-tools", commitSha } satisfies SkillUpdateRequest;
  }

  // A modified copy and a Skill of the user's own, each with a link inside.
  async function prepareLinkedFolders() {
    await installCopies({ modifiedIn: ["claude-code"] });

    for (const name of ["one", "two"]) {
      await mkdir(join(sandbox.rootDir, name), { recursive: true });
    }

    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
      ...localChange,
    });

    for (const folder of [claudeFolder(), notes]) {
      await linkFolder(join(sandbox.rootDir, "one"), join(folder, "shared"));
    }

    return { engine: sandbox.launchEngine(), notes };
  }

  // Something saves to Claude Code's folder just as Loadout deletes one of its
  // files, after the last check of all of it.
  async function saveDuringDeletion(
    what: (typeof lateSaves)[number],
    file = "notes.md"
  ) {
    const { rename: move, unlink: remove } = await realFs();
    let doomed: unknown;
    vi.mocked(rename).mockImplementation(async (from, to) => {
      await move(from, to);
      const path = String(from);

      if (
        !path.startsWith(sandbox.skillsFolderOf("claude-code")) ||
        !path.endsWith(join(".loadout-displaced", file))
      ) {
        return;
      }

      doomed = to;
      const folder = dirname(path);

      // Named so that most drives list it after SKILL.md.
      if (what === "a new file") {
        await writeFile(join(folder, "update.md"), "saved late");
      }

      if (what === "a new file in another folder") {
        await mkdir(join(folder, "templates"), { recursive: true });
        await writeFile(join(folder, "templates", "later.md"), "saved late");
      }

      if (what === "a file saved by replacing it") {
        await writeFile(path, "saved late");
      }
    });
    vi.mocked(unlink).mockImplementation(async (path) => {
      if (
        path === doomed &&
        what === "a file saved by a program that had it open"
      ) {
        await writeFile(path, "saved late");
      }

      return remove(path);
    });

    return () => {
      vi.mocked(rename).mockReset();
      vi.mocked(unlink).mockReset();
    };
  }

  return {
    claudeFolder,
    libraryFolder,
    installCopies,
    findRevision,
    prepareLinkedFolders,
    saveDuringDeletion,
  };
}
