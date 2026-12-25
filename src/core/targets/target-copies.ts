import { join } from "node:path";
import type { FolderVersion, Target, TargetCopyState } from "../api";
import {
  placementIn,
  type ManagedSkill,
  type SkillPlacement,
} from "../library/library-manifest-file";
import { isAsPlaced, type PlacedFiles } from "../skills/folder-contents";
import type { SkillFolderPlacementMode } from "../skills/place-skill-folder";
import { removeFolderIf } from "../skills/remove-folder";
import { checkCopyFolder } from "../skills/skill-folder";
import { isAsReviewed, reviewedVersion } from "./placement-check";

function requirePlacement(skill: ManagedSkill, target: Target): SkillPlacement {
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
    requirePlacement(skill, target)
  );
}

export function updateTargetCopy(
  skillName: string,
  placed: PlacedFiles
): SkillFolderPlacementMode {
  return {
    verifyDisplaced(contents) {
      if (!isAsPlaced(contents, placed))
        throw new Error(
          `${skillName} changed during the update. Review its copies and try again.`
        );
    },
  };
}

// What a Modified copy holds, for the user to agree to lose.
export async function requireEditsVersion(
  skill: ManagedSkill,
  target: Target
): Promise<FolderVersion> {
  const version = await reviewedVersion(
    join(target.skillsFolder, skill.name),
    skill
  );
  if (version === undefined)
    throw new Error(
      `Loadout can't read everything in ${target.name}'s copy of ${skill.name}, so it won't replace or delete it. Move or delete that folder yourself, then try again.`
    );
  return version;
}

// Deletes a copy that is still as Loadout placed it, or still holds the edits
// the user agreed to lose.
export function removeTargetCopy(
  skill: ManagedSkill,
  target: Target,
  agreedEdits?: FolderVersion
): Promise<"removed" | "kept" | "missing"> {
  const placement = requirePlacement(skill, target);
  return removeFolderIf(
    target.skillsFolder,
    skill.name,
    (contents) =>
      isAsPlaced(contents, placement) ||
      isAsReviewed(contents, agreedEdits, skill)
  );
}
