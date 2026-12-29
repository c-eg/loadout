import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { SkillFile } from "../sources/source-adapter";
import { moveAside, moveBack } from "../storage/atomic-rename";
import { isMissingPathError } from "../storage/missing-path";
import {
  deleteContents,
  IncompleteRecoveryError,
  isAsPlaced,
  LostSaveError,
  readContents,
  type FolderContents,
  type PlacedFiles,
} from "./folder-contents";
import { removeSkillFolder } from "./skill-folder";
import { reasonOf, workingFolderFor } from "./working-folder";
import { writeSkillFiles } from "./write-skill-files";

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

interface NewCopy {
  skillFolder: string;
  stagingFolder: string;
  placed: PlacedFiles;
  isLibraryCopy: boolean;
}

// Someone may have edited the new folder while later ones were being placed.
// Move it out of the live path before checking, so nothing changes after. What
// it replaced goes back before it is deleted, whether or not that works.
async function takeBack(
  { skillFolder, stagingFolder, placed, isLibraryCopy }: NewCopy,
  restoreOriginal: () => Promise<void>
): Promise<void> {
  try {
    await moveAside(skillFolder, stagingFolder);
  } catch (error) {
    if (isMissingPathError(error)) {
      return restoreOriginal();
    }

    throw error;
  }

  const problems: string[] = [];
  const contents = await readContents(stagingFolder).catch((error: unknown) => {
    problems.push(`The new copy can't be read (${reasonOf(error)}).`);
  });
  const isUntouched = !!contents && isAsPlaced(contents, placed);

  // Edits go on working where the user made them. But the Library has to match
  // its record, and nobody knows what a copy that can't be read holds.
  if (contents && !isUntouched && !isLibraryCopy) {
    try {
      await moveBack(stagingFolder, skillFolder);
    } catch (error) {
      throw new Error(`Modified new copy preserved at ${stagingFolder}.`, {
        cause: error,
      });
    }

    throw new Error("The new copy was modified, so it was kept.");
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

  if (!isGone) {
    problems.push(`The new copy is still at ${stagingFolder}.`);
  }

  if (problems.length) {
    throw new Error(problems.join(" "));
  }
}

async function create(copy: NewCopy): Promise<SkillFolderPlacement> {
  await moveBack(copy.stagingFolder, copy.skillFolder);

  return {
    folder: copy.skillFolder,
    placed: copy.placed,
    finish: () => Promise.resolve(true),
    rollBack: () => takeBack(copy, async () => {}),
  };
}

// A case-insensitive lookup may have matched a differently spelled Unmanaged
// Skill. Its original spelling is restored if the batch fails.
async function originalNameOf(parentFolder: string, skillName: string) {
  const names = await readdir(parentFolder);

  if (names.includes(skillName)) {
    return skillName;
  }

  return names.find((name) => name.toLowerCase() === skillName) ?? skillName;
}

async function replace(
  copy: NewCopy,
  parentFolder: string,
  skillName: string,
  mode: Exclude<SkillFolderPlacementMode, "create">
): Promise<SkillFolderPlacement> {
  const { skillFolder, stagingFolder, placed } = copy;
  const displacedFolder = workingFolderFor(
    parentFolder,
    skillName,
    "displaced"
  );
  const originalFolder = join(
    parentFolder,
    await originalNameOf(parentFolder, skillName)
  );
  let verified: FolderContents | undefined;

  async function verify() {
    if (mode === "restore") {
      return;
    }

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
      if (verified) {
        return deleteContents(displacedFolder, verified, skillFolder).catch(
          (error: unknown) => {
            if (error instanceof LostSaveError) {
              throw error;
            }

            return false;
          }
        );
      }

      // Loadout's own copy in the Library. Nobody misses what can't be deleted.
      await removeSkillFolder(displacedFolder).catch(() => {});

      return true;
    },
    rollBack: () =>
      takeBack(copy, () => moveBack(displacedFolder, originalFolder)),
  };
}

async function cleanUp(stagingFolder: string, error: unknown): Promise<void> {
  try {
    await removeSkillFolder(stagingFolder);
  } catch (cleanupError) {
    const message = `${messageOf(error)} Could not clean up ${stagingFolder} (${messageOf(cleanupError)}).`;
    // Where the user's files are matters most.
    throw error instanceof IncompleteRecoveryError
      ? new IncompleteRecoveryError(message, { cause: error })
      : new Error(message, { cause: cleanupError });
  }
}

// Writes the new copy beside its own path and only then moves it there, so a
// failure never leaves half a Skill or loses what it replaces.
export async function placeSkillFolder({
  parentFolder,
  skillName,
  files,
  mode,
  isLibraryCopy,
}: {
  parentFolder: string;
  skillName: string;
  files: SkillFile[];
  mode: SkillFolderPlacementMode;
  isLibraryCopy: boolean;
}): Promise<SkillFolderPlacement> {
  await mkdir(parentFolder, { recursive: true });
  const skillFolder = join(parentFolder, skillName);
  const stagingFolder = workingFolderFor(parentFolder, skillName, "staging");

  try {
    const placed = await writeSkillFiles(stagingFolder, skillName, files);
    const copy = { skillFolder, stagingFolder, placed, isLibraryCopy };

    return mode === "create"
      ? await create(copy)
      : await replace(copy, parentFolder, skillName, mode);
  } catch (error) {
    await cleanUp(stagingFolder, error);
    throw error;
  }
}
