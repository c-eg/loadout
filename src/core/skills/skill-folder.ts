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
  IncompleteRecoveryError,
  isAsPlaced,
  LostSaveError,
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
  // it is still there, because it was saved since or can't be deleted. Only
  // throws if a save was lost.
  finish(): Promise<boolean>;
  rollBack(): Promise<void>;
}

// This version of the Skill can't be kept here, whenever it is tried.
export class UnstorableSkillError extends SourceUnavailableError {
  constructor(
    readonly skillName: string,
    path?: string
  ) {
    super(
      `This drive can't keep every file in ${skillName} under its own name${path ? `, such as ${path}` : ""}.`
    );
  }
}

// What writing a file into a new folder ends in if its name isn't possible
// there, or is taken by one that differs only in letter case.
const impossibleNameCodes = new Set([
  "EEXIST",
  "EINVAL",
  "EISDIR",
  "ENAMETOOLONG",
  "ENOENT",
  "ENOTDIR",
]);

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

async function writeFilesInto(
  folder: string,
  skillName: string,
  files: SkillFile[]
) {
  for (const file of files) {
    assertSafeSkillFilePath(file.path);
    const path = join(folder, ...file.path.split("/"));
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, file.content, {
        mode: file.executable ? executableFileMode : regularFileMode,
      });
    } catch (error) {
      if (impossibleNameCodes.has((error as NodeJS.ErrnoException).code ?? ""))
        throw new UnstorableSkillError(skillName, file.path);
      throw error;
    }
  }
}

// Throws if Loadout can't tell.
export async function looksLikeSkill(folder: string): Promise<boolean> {
  try {
    const names = await readdir(folder);
    return (
      names.includes(skillEntryPoint) &&
      (await stat(join(folder, skillEntryPoint))).isFile()
    );
  } catch (error) {
    if (isMissingPathError(error)) return false;
    throw error;
  }
}

export async function isSkillFolder(folder: string): Promise<boolean> {
  return looksLikeSkill(folder).catch(() => false);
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
  // An Unmanaged Skill's name can be as long as a drive allows.
  const start = [...skillName].slice(0, 40).join("");
  return join(parentFolder, `.${start}.${randomUUID()}.loadout-${purpose}`);
}

// The rest of the message names files as they were called while being deleted.
export function reasonOf(error: unknown): string {
  return messageOf(error).split(", ")[0]!;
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
  const isMissing = () =>
    lstat(liveFolder).then(() => false, isMissingPathError);
  if (await isMissing()) return "missing";
  const contents = await readContents(liveFolder).catch(() => undefined);
  if (!contents || !isExpected(contents)) return "kept";
  try {
    await moveAside(liveFolder, displacedFolder);
  } catch (error) {
    if (await isMissing()) return "missing";
    throw error;
  }
  let failure: unknown;
  try {
    const found = await readContents(displacedFolder);
    if (
      isExpected(found) &&
      (await deleteContents(displacedFolder, found, liveFolder))
    )
      return "removed";
  } catch (error) {
    failure = error;
  }
  try {
    await moveBack(displacedFolder, liveFolder);
  } catch (error) {
    const lost = failure instanceof LostSaveError ? failure : undefined;
    if (isMissingPathError(error)) {
      if (lost) throw lost;
      return "missing";
    }
    throw new Error(
      `${lost ? `${lost.message} ` : ""}Could not put back ${liveFolder} (${messageOf(error)}). Original preserved at ${displacedFolder}.`,
      { cause: error }
    );
  }
  if (failure instanceof LostSaveError) throw failure;
  if (failure)
    throw new Error(
      `Some files in ${liveFolder} can't be deleted (${reasonOf(failure)}).`,
      { cause: failure }
    );
  return "kept";
}

export async function placeSkillFolder(
  parentFolder: string,
  skillName: string,
  files: SkillFile[],
  mode: SkillFolderPlacementMode,
  isLibraryCopy: boolean
): Promise<SkillFolderPlacement> {
  await mkdir(parentFolder, { recursive: true });
  const skillFolder = join(parentFolder, skillName);
  const stagingFolder = workingFolderFor(parentFolder, skillName, "staging");
  const placed: PlacedFiles = { contentHash: hashSkillFiles(files) };
  // Someone may have edited the new folder while later ones were being placed.
  // Move it out of the live path before checking, so nothing changes after. What
  // it replaced goes back before it is deleted, whether or not that works.
  async function takeBack(restoreOriginal: () => Promise<void>) {
    try {
      await moveAside(skillFolder, stagingFolder);
    } catch (error) {
      if (isMissingPathError(error)) return restoreOriginal();
      throw error;
    }
    const problems: string[] = [];
    const contents = await readContents(stagingFolder).catch(
      (error: unknown) => {
        problems.push(`The new copy can't be read (${reasonOf(error)}).`);
      }
    );
    const isUntouched = !!contents && isAsPlaced(contents, placed);
    // Edits go on working where the user made them. But the Library has to match
    // its record, and nobody knows what a copy that can't be read holds.
    if (contents && !isUntouched && !isLibraryCopy) {
      try {
        await moveBack(stagingFolder, skillFolder);
      } catch (error) {
        throw new Error(
          `Edits to the new copy preserved at ${stagingFolder}.`,
          { cause: error }
        );
      }
      throw new Error("The new copy was edited, so it was kept.");
    }
    await restoreOriginal().catch((error: unknown) => {
      problems.push(messageOf(error));
    });
    const isGone =
      isUntouched &&
      (await deleteContents(stagingFolder, contents, skillFolder).catch(
        (error: unknown) => {
          problems.push(
            error instanceof LostSaveError ? error.message : reasonOf(error)
          );
          return false;
        }
      ));
    if (!isGone) problems.push(`The new copy is still at ${stagingFolder}.`);
    if (problems.length) throw new Error(problems.join(" "));
  }
  try {
    await writeFilesInto(stagingFolder, skillName, files);
    const staged = await readContents(stagingFolder);
    const { contentHash, executeBits } = placedFilesIn(staged);
    // Two names can be one to this drive, such as Docs and docs. The copy would
    // look edited from the start.
    if (contentHash !== placed.contentHash)
      throw new UnstorableSkillError(
        skillName,
        files.find(({ path }) => !staged.has(path))?.path
      );
    placed.executeBits = executeBits;
    if (mode === "create") {
      await moveBack(stagingFolder, skillFolder);
      return {
        folder: skillFolder,
        placed,
        finish: () => Promise.resolve(true),
        rollBack: () => takeBack(async () => {}),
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
        throw new IncompleteRecoveryError(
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
          return deleteContents(displacedFolder, verified, skillFolder).catch(
            (error: unknown) => {
              if (error instanceof LostSaveError) throw error;
              return false;
            }
          );
        // Loadout's own copy in the Library. Nobody misses what can't be deleted.
        await removeSkillFolder(displacedFolder).catch(() => {});
        return true;
      },
      rollBack: () => takeBack(() => moveBack(displacedFolder, originalFolder)),
    };
  } catch (error) {
    try {
      await removeSkillFolder(stagingFolder);
    } catch (cleanupError) {
      const message = `${messageOf(error)} Could not clean up ${stagingFolder} (${messageOf(cleanupError)}).`;
      // Where the user's files are matters most.
      throw error instanceof IncompleteRecoveryError
        ? new IncompleteRecoveryError(message, { cause: error })
        : new Error(message, { cause: cleanupError });
    }
    throw error;
  }
}
