import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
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

// "restore" swaps out Loadout's own copy in the Library. Anything else that is
// swapped out is checked first, in the state it was moved in.
export type SkillFolderPlacementMode =
  "create" | "restore" | { verifyDisplaced(folder: string): Promise<void> };

// What tells a copy as Loadout placed it from one changed since. Which files
// can run is read back after placing them, because not every filesystem keeps
// that. On Windows none can.
export interface PlacedFiles {
  contentHash: string;
  // Who can run each file that anyone can, by its path.
  executeBits?: Record<string, number>;
}

export interface SkillFolderPlacement {
  folder: string;
  placed: PlacedFiles;
  displacedFolder?: string;
  // A program that had a file open can still save to it after the move.
  verifyAgain?(): Promise<void>;
  // Deletes what was replaced. False if that changed at the last moment, so it
  // is back in its place instead.
  commit(): Promise<boolean>;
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

async function readExecuteBits(
  folder: string
): Promise<Record<string, number>> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const bits: Record<string, number> = {};
  for (const path of entries
    .filter((entry) => entry.isFile() && !isOsMetadataFile(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted()) {
    const { mode } = await stat(path);
    if (mode & anyExecuteBit)
      bits[relative(folder, path).split(sep).join("/")] = mode & anyExecuteBit;
  }
  return bits;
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
  placed: PlacedFiles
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
    if (hashSkillFiles(files) !== placed.contentHash) return "modified";
    return !placed.executeBits ||
      JSON.stringify(await readExecuteBits(folder)) ===
        JSON.stringify(placed.executeBits)
      ? "synced"
      : "modified";
  } catch {
    return "modified";
  }
}

async function describeEntry(path: string): Promise<string[]> {
  const entry = await lstat(path);
  if (entry.isSymbolicLink()) return ["link", await readlink(path)];
  if (entry.isDirectory()) return ["folder"];
  if (!entry.isFile()) return ["other"];
  const contents = createHash("sha256");
  for await (const chunk of createReadStream(path)) contents.update(chunk);
  return ["file", contents.digest("hex"), `${entry.mode & anyExecuteBit}`];
}

// Covers everything the user could lose, whatever is at the path. It reads the
// files, because their sizes and times can stay the same after a change. Moving
// the folder changes nothing here. A link counts by where it leads, because
// replacing or deleting it leaves the linked files alone.
export async function folderVersion(path: string): Promise<FolderVersion> {
  const described = [await describeEntry(path)];
  if (described[0]![0] === "folder") {
    const entries = await readdir(path, {
      recursive: true,
      withFileTypes: true,
    });
    for (const entry of entries) {
      if (entry.isFile() && isOsMetadataFile(entry.name)) continue;
      const inside = join(entry.parentPath, entry.name);
      described.push([
        relative(path, inside),
        ...(await describeEntry(inside)),
      ]);
    }
  }
  return createHash("sha256")
    .update(
      described
        .map((entry) => JSON.stringify(entry))
        .toSorted()
        .join("\n")
    )
    .digest("hex");
}

export async function removeSkillFolder(folder: string): Promise<void> {
  await removeWithTransientLockRetry(folder, { recursive: true, force: true });
}

function workingFolderFor(
  parentFolder: string,
  skillName: string,
  purpose: "staging" | "displaced"
): string {
  return join(parentFolder, `.${skillName}.${randomUUID()}.loadout-${purpose}`);
}

function moveFolder(from: string, to: string): Promise<void> {
  return renameWithTransientLockRetry(from, to, { overwrite: "forbid" });
}

// Deletes a folder only if it holds what is expected. Moves it aside to look
// again, so nothing saved during Windows lock retries is lost.
export async function removeFolderIf(
  parentFolder: string,
  name: string,
  isExpected: (folder: string) => Promise<boolean>
): Promise<"removed" | "kept" | "missing"> {
  const liveFolder = join(parentFolder, name);
  const displacedFolder = workingFolderFor(parentFolder, name, "displaced");
  if (await lstat(liveFolder).then(() => false, isMissingPathError))
    return "missing";
  if (!(await isExpected(liveFolder))) return "kept";
  try {
    await moveFolder(liveFolder, displacedFolder);
  } catch (error) {
    if (isMissingPathError(error)) return "missing";
    throw error;
  }
  if (await isExpected(displacedFolder)) {
    await removeSkillFolder(displacedFolder);
    return "removed";
  }
  try {
    await moveFolder(displacedFolder, liveFolder);
  } catch (error) {
    if (isMissingPathError(error)) return "missing";
    throw new Error(
      `Could not put back ${liveFolder} (${messageOf(error)}). Original preserved at ${displacedFolder}.`,
      { cause: error }
    );
  }
  return "kept";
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
  const placed: PlacedFiles = { contentHash: hashSkillFiles(files) };
  // Someone may have edited the new folder while later ones were being placed.
  // Move it out of the live path before checking, so nothing changes after.
  async function takeBack() {
    try {
      await moveFolder(skillFolder, stagingFolder);
    } catch (error) {
      if (isMissingPathError(error)) return;
      throw error;
    }
    if ((await checkCopyFolder(stagingFolder, placed)) === "synced")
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
    placed.executeBits = await readExecuteBits(stagingFolder);
    if (mode === "create") {
      await moveFolder(stagingFolder, skillFolder);
      return {
        folder: skillFolder,
        placed,
        commit: () => Promise.resolve(true),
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
    async function verifyAgain() {
      if (typeof mode === "object") await mode.verifyDisplaced(displacedFolder);
    }
    async function rollBack() {
      await takeBack();
      await moveFolder(displacedFolder, originalFolder);
    }
    return {
      folder: originalFolder,
      placed,
      displacedFolder,
      verifyAgain,
      async commit() {
        try {
          await verifyAgain();
        } catch {
          await rollBack();
          return false;
        }
        // Whatever can't be deleted now is out of the way.
        await removeSkillFolder(displacedFolder).catch(() => {});
        return true;
      },
      rollBack,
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
