import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { SkillFile } from "../sources/source-adapter";
import { renameWithTransientLockRetry } from "../storage/atomic-rename";
import { removeWithTransientLockRetry } from "../storage/remove-with-retry";

export const skillEntryPoint = "SKILL.md";

// "replace" swaps out an Unmanaged Skill, which must still be a Skill, while
// "restore" swaps out a managed copy, whatever it holds now.
export type SkillFolderPlacementMode =
  | "create"
  | "replace"
  | "restore"
  | {
      verifyDisplaced(folder: string): Promise<void>;
      canDiscardReplacement(folder: string): Promise<boolean>;
    };

export interface SkillFolderPlacement {
  folder: string;
  displacedFolder?: string;
  commit(): Promise<void>;
  rollBack(): Promise<void>;
}

const executableFileMode = 0o777;
const regularFileMode = 0o666;
const anyExecuteBit = 0o111;
const windowsDrivePrefix = /^[a-zA-Z]:/;

export function isSafeSkillFilePath(path: string): boolean {
  if (path === "" || path.includes("\\") || path.includes("\0")) {
    return false;
  }
  const segments = path.split("/");
  return (
    !windowsDrivePrefix.test(segments[0] ?? "") &&
    segments.every(
      (segment) => segment !== "" && segment !== "." && segment !== ".."
    )
  );
}

export function unsafeSkillFilePathMessage(path: string): string {
  return `This Skill contains an unsafe file path: ${path}`;
}

export function assertSafeSkillFilePath(path: string): void {
  if (!isSafeSkillFilePath(path)) {
    throw new Error(unsafeSkillFilePathMessage(path));
  }
}

export function findUnsafeSkillFilePath(
  paths: Iterable<string>
): string | undefined {
  for (const path of paths) {
    if (!isSafeSkillFilePath(path)) {
      return path;
    }
  }
  return undefined;
}

async function writeFilesInto(folder: string, files: SkillFile[]) {
  for (const file of files) {
    assertSafeSkillFilePath(file.path);
    const path = join(folder, ...file.path.split("/"));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.content, {
      mode: file.executable ? executableFileMode : regularFileMode,
    });
  }
}

export async function isSkillFolder(folder: string): Promise<boolean> {
  try {
    const names = await readdir(folder);
    return (
      names.includes(skillEntryPoint) &&
      (await stat(join(folder, skillEntryPoint))).isFile()
    );
  } catch {
    return false;
  }
}

export async function readSkillFolder(folder: string): Promise<SkillFile[]> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        const [content, { mode }] = await Promise.all([
          readFile(path),
          stat(path),
        ]);
        return {
          path: relative(folder, path).split(sep).join("/"),
          content,
          executable: (mode & anyExecuteBit) !== 0,
        };
      })
  );
}

export async function removeSkillFolder(folder: string): Promise<void> {
  await removeWithTransientLockRetry(folder, { recursive: true, force: true });
}

export function workingFolderFor(
  parentFolder: string,
  skillName: string,
  purpose: "staging" | "displaced"
): string {
  return join(parentFolder, `.${skillName}.${randomUUID()}.loadout-${purpose}`);
}

export function moveFolder(from: string, to: string): Promise<void> {
  return renameWithTransientLockRetry(from, to, { overwrite: "forbid" });
}

export async function placeSkillFolder(
  parentFolder: string,
  skillName: string,
  files: SkillFile[],
  mode: SkillFolderPlacementMode
): Promise<SkillFolderPlacement> {
  await mkdir(parentFolder, { recursive: true });
  const skillFolder = join(parentFolder, skillName);
  const stagingFolder = workingFolderFor(parentFolder, skillName, "staging");
  try {
    await writeFilesInto(stagingFolder, files);
    if (mode === "create") {
      await moveFolder(stagingFolder, skillFolder);
      return {
        folder: skillFolder,
        commit: () => Promise.resolve(),
        rollBack: () => removeSkillFolder(skillFolder),
      };
    }
    const displacedFolder = workingFolderFor(
      parentFolder,
      skillName,
      "displaced"
    );
    // A case-insensitive lookup may have matched a differently spelled
    // Unmanaged Skill. Restore its original spelling if the batch fails.
    const names = await readdir(parentFolder);
    const originalName = names.includes(skillName)
      ? skillName
      : (names.find((name) => name.toLowerCase() === skillName) ?? skillName);
    const originalFolder = join(parentFolder, originalName);
    const assertStillSkill = async (folder: string) => {
      if (mode === "replace" && !(await isSkillFolder(folder))) {
        throw new Error(
          `${skillFolder} is no longer a Skill. Check that folder and try again.`
        );
      }
    };
    await assertStillSkill(skillFolder);
    await moveFolder(skillFolder, displacedFolder);
    try {
      // Verify the folder we actually moved, including changes during rename retries.
      await assertStillSkill(displacedFolder);
      if (typeof mode === "object") await mode.verifyDisplaced(displacedFolder);
      await moveFolder(stagingFolder, skillFolder);
    } catch (error) {
      try {
        await moveFolder(displacedFolder, originalFolder);
      } catch (recoveryError) {
        throw new Error(
          `${messageOf(error)} Recovery incomplete for ${originalFolder} (${messageOf(recoveryError)}). Original preserved at ${displacedFolder}.`,
          { cause: recoveryError }
        );
      }
      throw error;
    }
    return {
      folder: originalFolder,
      displacedFolder,
      commit: () => removeSkillFolder(displacedFolder),
      async rollBack() {
        if (typeof mode === "object") {
          // Move the replacement out of the live path before checking it.
          // Someone may have edited it while later copies were being placed.
          await moveFolder(skillFolder, stagingFolder);
          if (!(await mode.canDiscardReplacement(stagingFolder))) {
            try {
              await moveFolder(stagingFolder, skillFolder);
            } catch (error) {
              throw new Error(`Local edits preserved at ${stagingFolder}.`, {
                cause: error,
              });
            }
            throw new Error("The updated copy has local edits and was kept.");
          }
          await removeSkillFolder(stagingFolder);
        } else {
          await removeSkillFolder(skillFolder);
        }
        await moveFolder(displacedFolder, originalFolder);
      },
    };
  } catch (error) {
    try {
      await removeSkillFolder(stagingFolder);
    } catch (cleanupError) {
      throw new Error(
        `${messageOf(error)} Could not clean up ${stagingFolder} (${messageOf(cleanupError)}).`,
        { cause: cleanupError }
      );
    }
    throw error;
  }
}
