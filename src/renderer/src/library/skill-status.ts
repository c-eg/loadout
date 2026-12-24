import type {
  AvailableUpdate,
  LibrarySkill,
} from "../../../shared/loadout-bridge";

export function hasAvailableUpdate(
  skill: LibrarySkill
): skill is LibrarySkill & { update: AvailableUpdate } {
  return skill.update?.kind === "available";
}
