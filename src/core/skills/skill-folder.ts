import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { FolderVersion, TargetCopyState } from "../api";
import type { SkillFile } from "../sources/source-adapter";
import { renameWithTransientLockRetry } from "../storage/atomic-rename";
import { isMissingPathError } from "../storage/missing-path";
import { removeWithTransientLockRetry } from "../storage/remove-with-retry";
import { hashSkillFiles, isOsMetadataFile } from "./skill-content-hash";

export const skillEntryPoint = "SKILL.md";

// "restore" swaps out a managed copy, whatever it holds now. Anything else that
// is swapped out is checked first, in the state it was moved in.
export type SkillFolderPlacementMode =
  "create" | "restore" | { verifyDisplaced(folder: string): Promise<void> };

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

// Loadout only ever places real files and folders, so anything else (such as a
// folder link) means the copy was changed outside Loadout.
async function holdsOnlyFilesAndFolders(folder: string): Promise<boolean> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  return entries.every((entry) => entry.isFile() || entry.isDirectory());
}

export async function checkCopyFolder(
  folder: string,
  placedContentHash: string
): Promise<TargetCopyState> {
  // A copy Loadout can't read, or one replaced by a file or link, can't be shown
  // to match the Library, so it counts as modified and is never deleted unasked.
  try {
    if (!(await lstat(folder)).isDirectory()) {
      return "modified";
    }
  } catch (error) {
    return isMissingPathError(error) ? "missing" : "modified";
  }
  try {
    if (!(await holdsOnlyFilesAndFolders(folder))) {
      return "modified";
    }
    const files = await readSkillFolder(folder);
    return hashSkillFiles(files) === placedContentHash ? "synced" : "modified";
  } catch {
    return "modified";
  }
}

// Undefined unless the folder is a Skill. Goes by size and time, so a large
// folder isn't read in full each time. Moving it changes neither. Replacing a
// link leaves the linked files alone, so only where it leads counts.
export async function skillFolderVersion(
  folder: string
): Promise<FolderVersion | undefined> {
  if (!(await isSkillFolder(folder))) return undefined;
  if ((await lstat(folder)).isSymbolicLink())
    return `link:${await readlink(folder)}`;
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const described = await Promise.all(
    entries
      .filter((entry) => !entry.isDirectory() && !isOsMetadataFile(entry.name))
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        const { size, mtimeMs } = await lstat(path);
        return JSON.stringify([relative(folder, path), size, mtimeMs]);
      })
  );
  return createHash("sha256")
    .update(described.toSorted().join("\n"))
    .digest("hex");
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
  // Someone may have edited the new folder while later ones were being placed.
  // Move it out of the live path before checking, so nothing changes after.
  async function takeBack() {
    try {
      await moveFolder(skillFolder, stagingFolder);
    } catch (error) {
      if (isMissingPathError(error)) return;
      throw error;
    }
    if (
      (await checkCopyFolder(stagingFolder, hashSkillFiles(files))) === "synced"
    )
      return removeSkillFolder(stagingFolder);
    try {
      await moveFolder(stagingFolder, skillFolder);
    } catch (error) {
      throw new Error(`Edits to the new copy preserved at ${stagingFolder}.`, {
        cause: error,
      });
    }
    throw new Error("The new copy was edited, so it was kept.");
  }
  try {
    await writeFilesInto(stagingFolder, files);
    if (mode === "create") {
      await moveFolder(stagingFolder, skillFolder);
      return {
        folder: skillFolder,
        commit: () => Promise.resolve(),
        rollBack: takeBack,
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
    await moveFolder(skillFolder, displacedFolder);
    try {
      // Verify the folder we actually moved, including changes during rename retries.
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
        await takeBack();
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
