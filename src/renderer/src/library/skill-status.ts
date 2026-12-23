import type {
  AvailableUpdate,
  LibrarySkill,
} from "../../../shared/loadout-bridge";

export function hasAvailableUpdate(
  skill: LibrarySkill
): skill is LibrarySkill & { update: AvailableUpdate } {
  return skill.update?.kind === "available";
}

export function hasDrift(skill: LibrarySkill) {
  return skill.activeTargets.some(
    ({ copy }) => copy === "modified" || copy === "missing"
  );
}
