import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { Target, TargetCopyState } from "../api";
import {
  placementIn,
  type ManagedSkill,
  type SkillPlacement,
} from "../library/library-manifest-file";
import { isMissingPathError } from "../storage/missing-path";
import { hashSkillFiles } from "../skills/skill-content-hash";
import {
  moveFolder,
  readSkillFolder,
  removeSkillFolder,
  workingFolderFor,
  type SkillFolderPlacementMode,
} from "../skills/skill-folder";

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

export function requirePlacement(
  skill: ManagedSkill,
  target: Target
): SkillPlacement {
  const placement = placementIn(skill, target.id);
  if (!placement) {
    throw new Error(`${skill.name} isn't active in ${target.name}.`);
  }
  return placement;
}

export async function checkPlacedCopy(
  skill: ManagedSkill,
  target: Target
): Promise<TargetCopyState> {
  return checkCopyFolder(
    join(target.skillsFolder, skill.name),
    requirePlacement(skill, target).contentHash
  );
}

export function updateTargetCopy(
  skillName: string,
  incomingHash: string,
  expectedHash?: string
): SkillFolderPlacementMode {
  return {
    async verifyDisplaced(folder) {
      if (
        expectedHash &&
        (await checkCopyFolder(folder, expectedHash)) !== "synced"
      ) {
        throw new Error(
          `${skillName} changed during the update. Review its copies and try again.`
        );
      }
    },
    async canDiscardReplacement(folder) {
      return (await checkCopyFolder(folder, incomingHash)) === "synced";
    },
  };
}

export type SyncedCopyRemovalOutcome = "removed" | "modified" | "missing";

export async function removeSyncedSkillFolder(
  parentFolder: string,
  skillName: string,
  placedContentHash: string
): Promise<SyncedCopyRemovalOutcome> {
  const liveFolder = join(parentFolder, skillName);
  const initial = await checkCopyFolder(liveFolder, placedContentHash);
  if (initial !== "synced") {
    return initial;
  }
  const displacedFolder = workingFolderFor(
    parentFolder,
    skillName,
    "displaced"
  );
  try {
    await moveFolder(liveFolder, displacedFolder);
  } catch (error) {
    if (isMissingPathError(error)) {
      return "missing";
    }
    throw error;
  }
  // Verify the folder we actually moved, including any edits saved during
  // Windows lock retries before the rename completed.
  const verified = await checkCopyFolder(displacedFolder, placedContentHash);
  if (verified === "synced") {
    await removeSkillFolder(displacedFolder);
    return "removed";
  }
  if (verified === "missing") {
    return "missing";
  }
  try {
    await moveFolder(displacedFolder, liveFolder);
  } catch (recoveryError) {
    throw new Error(
      `Could not restore modified copy at ${liveFolder} (${messageOf(recoveryError)}). Original preserved at ${displacedFolder}.`,
      { cause: recoveryError }
    );
  }
  return "modified";
}
