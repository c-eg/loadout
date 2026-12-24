import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { TargetCopyState } from "../api";
import {
  SourceUnavailableError,
  type SkillFile,
} from "../sources/source-adapter";
import { moveAside, moveBack } from "../storage/atomic-rename";
import { isMissingPathError } from "../storage/missing-path";
import { removeWithTransientLockRetry } from "../storage/remove-with-retry";
import {
  deleteContents,
  isAsPlaced,
  placedFilesIn,
  readContents,
  skillEntryPoint,
  type FolderContents,
  type PlacedFiles,
} from "./folder-contents";
import { hashSkillFiles } from "./skill-content-hash";

// "restore" swaps out Loadout's own copy in the Library. Anything else that is
// swapped out is checked first, in the state it was moved in.
export type SkillFolderPlacementMode =
  "create" | "restore" | { verifyDisplaced(contents: FolderContents): void };

export interface SkillFolderPlacement {
  folder: string;
  placed: PlacedFiles;
  displacedFolder?: string;
  // A program that had a file open can still save to it after the move.
  verifyAgain?(): Promise<void>;
  // Deletes what was replaced, once the change is on record. False if some of
  // it is still there, because it was saved since or can't be deleted.
  finish(): Promise<boolean>;
  rollBack(): Promise<void>;
}

// This version of the Skill can't be kept here, whenever it is tried.
export class UnstorableSkillError extends SourceUnavailableError {
  constructor(
    readonly skillName: string,
    files: SkillFile[],
    stored: FolderContents
  ) {
    const lost = files.find(({ path }) => !stored.has(path));
    super(
      `This drive can't keep every file in ${skillName} under its own name${lost ? `, such as ${lost.path}` : ""}.`
    );
  }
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

export async function checkCopyFolder(
  folder: string,
  placed: PlacedFiles
): Promise<TargetCopyState> {
  // A copy Loadout can't read, or one replaced by a file or link, can't be shown
  // to match the Library, so it counts as modified and is never deleted unasked.
  try {
    await lstat(folder);
  } catch (error) {
    return isMissingPathError(error) ? "missing" : "modified";
  }
  const contents = await readContents(folder).catch(() => undefined);
  return contents && isAsPlaced(contents, placed) ? "synced" : "modified";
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

// Deletes a folder that was moved aside, if it holds what is expected. False if
// any of it is left.
async function deleteIf(
  folder: string,
  isExpected: (contents: FolderContents) => boolean
): Promise<boolean> {
  const contents = await readContents(folder).catch(() => undefined);
  return (
    !!contents &&
    isExpected(contents) &&
    (await deleteContents(folder, contents))
  );
}

// Deletes a folder only if it holds what is expected. Moves it aside to look
// again, so nothing saved during Windows lock retries is lost. Whatever is left
// goes back to where it was.
export async function removeFolderIf(
  parentFolder: string,
  name: string,
  isExpected: (contents: FolderContents) => boolean
): Promise<"removed" | "kept" | "missing"> {
  const liveFolder = join(parentFolder, name);
  const displacedFolder = workingFolderFor(parentFolder, name, "displaced");
  if (await lstat(liveFolder).then(() => false, isMissingPathError))
    return "missing";
  const contents = await readContents(liveFolder).catch(() => undefined);
  if (!contents || !isExpected(contents)) return "kept";
  try {
    await moveAside(liveFolder, displacedFolder);
  } catch (error) {
    if (isMissingPathError(error)) return "missing";
    throw error;
  }
  let failure: unknown;
  try {
    if (await deleteIf(displacedFolder, isExpected)) return "removed";
  } catch (error) {
    failure = error;
  }
  try {
    await moveBack(displacedFolder, liveFolder);
  } catch (error) {
    if (isMissingPathError(error)) return "missing";
    throw new Error(
      `Could not put back ${liveFolder} (${messageOf(error)}). Original preserved at ${displacedFolder}.`,
      { cause: error }
    );
  }
  if (failure) {
    // The rest of it names files as they were called while being deleted.
    const [reason] = messageOf(failure).split(", ");
    throw new Error(
      `Some files in ${liveFolder} can't be deleted (${reason}).`,
      { cause: failure }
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
      await moveAside(skillFolder, stagingFolder);
    } catch (error) {
      if (isMissingPathError(error)) return;
      throw error;
    }
    if (await deleteIf(stagingFolder, (found) => isAsPlaced(found, placed)))
      return;
    try {
      await moveBack(stagingFolder, skillFolder);
    } catch (error) {
      throw new Error(`Edits to the new copy preserved at ${stagingFolder}.`, {
        cause: error,
      });
    }
    throw new Error("The new copy was edited, so it was kept.");
  }
  try {
    await writeFilesInto(stagingFolder, files);
    const staged = await readContents(stagingFolder);
    const { contentHash, executeBits } = placedFilesIn(staged);
    // Two names can be one to this drive, such as Docs and docs. The copy would
    // look edited from the start.
    if (contentHash !== placed.contentHash)
      throw new UnstorableSkillError(skillName, files, staged);
    placed.executeBits = executeBits;
    if (mode === "create") {
      await moveBack(stagingFolder, skillFolder);
      return {
        folder: skillFolder,
        placed,
        finish: () => Promise.resolve(true),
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
    let verified: FolderContents | undefined;
    async function verify() {
      if (typeof mode !== "object") return;
      const contents = await readContents(displacedFolder);
      mode.verifyDisplaced(contents);
      verified = contents;
    }
    await moveAside(skillFolder, displacedFolder);
    try {
      // Verify the folder we actually moved, including changes during rename retries.
      await verify();
      await moveBack(stagingFolder, skillFolder);
    } catch (error) {
      try {
        await moveBack(displacedFolder, originalFolder);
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
      placed,
      displacedFolder,
      verifyAgain: verify,
      async finish() {
        if (verified)
          return deleteContents(displacedFolder, verified).catch(() => false);
        // Loadout's own copy in the Library. Nobody misses what can't be deleted.
        await removeSkillFolder(displacedFolder).catch(() => {});
        return true;
      },
      async rollBack() {
        await takeBack();
        await moveBack(displacedFolder, originalFolder);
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
