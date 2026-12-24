import type {
  AvailableUpdate,
  LibrarySkill,
} from "../../../shared/loadout-bridge";

export type UpdatableSkill = LibrarySkill & { update: AvailableUpdate };

export function hasAvailableUpdate(
  skill: LibrarySkill
): skill is UpdatableSkill {
  return skill.update?.kind === "available";
}
