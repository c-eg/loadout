import { join } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { Target, TargetCopyState } from "../api";
import {
  placementIn,
  type ManagedSkill,
  type SkillPlacement,
} from "../library/library-manifest-file";
import { isMissingPathError } from "../storage/missing-path";
import {
  checkCopyFolder,
  moveFolder,
  removeSkillFolder,
  workingFolderFor,
  type SkillFolderPlacementMode,
} from "../skills/skill-folder";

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

// Without a hash, the user has agreed to lose whatever the copy holds.
export function updateTargetCopy(
  skillName: string,
  expectedHash?: string
): SkillFolderPlacementMode {
  if (!expectedHash) return "restore";
  return {
    async verifyDisplaced(folder) {
      if ((await checkCopyFolder(folder, expectedHash)) !== "synced")
        throw new Error(
          `${skillName} changed during the update. Review its copies and try again.`
        );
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
