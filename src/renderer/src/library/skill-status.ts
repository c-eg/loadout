import type {
  ActiveTarget,
  AvailableUpdate,
  LibrarySkill,
} from "../../../shared/loadout-bridge";

export function hasAvailableUpdate(
  skill: LibrarySkill
): skill is LibrarySkill & { update: AvailableUpdate } {
  return skill.update?.kind === "available";
}

export function isDrift(copy: ActiveTarget["copy"] | undefined) {
  return copy === "modified" || copy === "missing";
}

export function hasDrift(
  skill: LibrarySkill,
  targetId: ActiveTarget["id"] | "" = ""
) {
  return skill.activeTargets.some(
    ({ id, copy }) => (!targetId || id === targetId) && isDrift(copy)
  );
}
