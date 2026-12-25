import type {
  FolderVersion,
  PlacementConflict,
  Target,
  TargetCleanup,
} from "../api";
import {
  isPlacedIn,
  type ManagedSkill,
} from "../library/library-manifest-file";
import type { LibraryWriter } from "../library/library-turns";
import type { PlannedCopy } from "../library/place-copies";
import type { SkillFolderPlacementMode } from "../skills/place-skill-folder";
import { findConflict, replaceAsReviewed } from "../targets/placement-check";
import { checkPlacedCopy, removeTargetCopy } from "../targets/target-copies";

interface Place {
  skill: ManagedSkill;
  target: Target;
  // The Unmanaged Skill the user agreed to replace there.
  agreedVersion?: FolderVersion;
}

// A conflict leaves what is in the way alone until the user agrees to replace it
// as it is now.
export async function planPlacement(
  target: Target,
  skillName: string,
  agreedVersion: FolderVersion | undefined,
  skill?: ManagedSkill
): Promise<
  | { mode: SkillFolderPlacementMode; conflict?: undefined }
  | { mode?: undefined; conflict: PlacementConflict }
> {
  const conflict = await findConflict(target, skillName, skill);
  if (!conflict) return { mode: "create" };
  return conflict.kind === "unmanaged-skill" &&
    conflict.version === agreedVersion
    ? { mode: replaceAsReviewed(target, skillName, agreedVersion, skill) }
    : { conflict };
}

// A Missing copy counts as off, so turning the Skill on puts it back.
export async function isOnIn(
  skill: ManagedSkill,
  target: Target
): Promise<boolean> {
  return (
    isPlacedIn(skill, target.id) &&
    (await checkPlacedCopy(skill, target)) !== "missing"
  );
}

export async function planLibraryCopy(
  skill: ManagedSkill,
  target: Target,
  mode: SkillFolderPlacementMode,
  library: LibraryWriter
): Promise<{ copy: PlannedCopy; placed: ManagedSkill }> {
  const files = await library.readLibraryCopy(skill);
  const placement = { targetId: target.id, contentHash: skill.contentHash };
  const others = skill.placements.filter(
    ({ targetId }) => targetId !== target.id
  );
  return {
    copy: {
      targetId: target.id,
      parentFolder: target.skillsFolder,
      skillName: skill.name,
      files,
      mode,
    },
    placed: { ...skill, placements: [...others, placement] },
  };
}

// Places every copy together, so a failure turns none of them on.
export async function turnOn(
  places: Place[],
  library: LibraryWriter
): Promise<{ turnedOn: Place[]; leftAlone: PlacementConflict[] }> {
  const copies: PlannedCopy[] = [];
  const placedSkills = new Map<string, ManagedSkill>();
  const turnedOn: Place[] = [];
  const leftAlone: PlacementConflict[] = [];
  for (const place of places) {
    const { skill, target, agreedVersion } = place;
    if (await isOnIn(skill, target)) continue;
    const plan = await planPlacement(target, skill.name, agreedVersion, skill);
    if (plan.conflict) {
      leftAlone.push(plan.conflict);
      continue;
    }
    const { copy, placed } = await planLibraryCopy(
      placedSkills.get(skill.name) ?? skill,
      target,
      plan.mode,
      library
    );
    copies.push(copy);
    placedSkills.set(skill.name, placed);
    turnedOn.push(place);
  }
  if (copies.length) await library.place(copies, [...placedSkills.values()]);
  return { turnedOn, leftAlone };
}

export async function turnOff(
  skills: ManagedSkill[],
  target: Target,
  library: LibraryWriter
): Promise<Pick<TargetCleanup, "removedSkills" | "keptModifiedCopies">> {
  // A Missing copy is only taken off the record. There is nothing to remove.
  const removedSkills: string[] = [];
  const keptModifiedCopies: string[] = [];
  for (const skill of skills) {
    if (!isPlacedIn(skill, target.id)) continue;
    const outcome = await removeTargetCopy(skill, target);
    if (outcome === "kept") {
      keptModifiedCopies.push(skill.name);
      continue;
    }
    await library.removePlacement(skill.name, target.id);
    if (outcome === "removed") removedSkills.push(skill.name);
  }
  return { removedSkills, keptModifiedCopies };
}
