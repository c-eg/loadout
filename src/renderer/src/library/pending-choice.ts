import type {
  ActiveTarget,
  FolderVersion,
  LibraryOverview,
  LibrarySkill,
  Target,
  UnmanagedSkill,
} from "../../../shared/loadout-bridge";
import {
  copyIn,
  editedIn,
  isEdited,
  isUnseen,
  mayHaveOwnVersion,
  namesOn,
} from "./skill-places";
import { hasAvailableUpdate, type UpdatableSkill } from "./skill-status";

export type PendingChoice = (
  | {
      kind: "replace-own-version";
      skill: LibrarySkill;
      target: Target;
      version: FolderVersion;
    }
  | {
      kind: "turn-off-edited";
      skill: LibrarySkill;
      target: Target;
      version: FolderVersion;
    }
  | { kind: "resolve-edits"; skill: LibrarySkill; copies: ActiveTarget[] }
  // Each edited Skill says what the user would lose by updating it.
  | { kind: "update-edited"; skill: UpdatableSkill }
  | { kind: "update-all"; skills: UpdatableSkill[] }
  | { kind: "remove-from-library"; skill: LibrarySkill }
  | {
      kind: "delete-unmanaged-skill";
      skill: UnmanagedSkill;
      version: FolderVersion;
    }
  | {
      kind: "turn-off-skills";
      target: Target;
      skillNames: string[];
      /** The Skills to turn off, and any whose Modified copies stay. */
      among: string[];
    }
  // The Skills that were on there.
  | { kind: "stop-managing"; target: Target; skillNames: string[] }
) & {
  // Asked again, because their last answer was about files that have changed.
  again?: boolean;
};

// Nothing to ask about unless some have edits.
export function askAboutUpdating(
  skills: UpdatableSkill[],
  again?: boolean
): PendingChoice | undefined {
  if (!skills.some(isEdited)) return undefined;
  return skills.length > 1
    ? { kind: "update-all", skills, again }
    : { kind: "update-edited", skill: skills[0]!, again };
}

// The same question while things change around it, or nothing once it no longer
// applies. It keeps the versions of the files the user was asked about, so an
// answer never covers edits made since.
export function reviseChoice(
  choice: PendingChoice,
  overview: LibraryOverview
): PendingChoice | undefined {
  const { skills, targets, unmanagedSkills } = overview;
  const target =
    "target" in choice
      ? targets.find(({ id, enabled }) => enabled && id === choice.target.id)
      : undefined;
  if (choice.kind === "stop-managing" || choice.kind === "turn-off-skills") {
    if (!target) return undefined;
    const now =
      choice.kind === "stop-managing"
        ? namesOn(skills, target)
        : skills
            .filter((skill) => copyIn(skill, target) === "synced")
            .map(({ name }) => name);
    const skillNames = now.filter((name) => choice.skillNames.includes(name));
    return skillNames.length ? { ...choice, target, skillNames } : undefined;
  }
  if (choice.kind === "update-all" || choice.kind === "update-edited") {
    const asked = choice.kind === "update-all" ? choice.skills : [choice.skill];
    let { again } = choice;
    const now = skills.filter(hasAvailableUpdate).flatMap((skill) => {
      const before = asked.find(({ name }) => name === skill.name);
      if (!before) return [];
      again ||= before.update.commitSha !== skill.update.commitSha;
      return [{ skill, before }];
    });
    // Edits the user wasn't asked about have no version, so no answer covers them.
    return askAboutUpdating(
      now.map(({ skill, before }) => ({
        ...skill,
        activeTargets: skill.activeTargets.map((copy) => ({
          ...copy,
          version: editedIn(before).find(({ id }) => id === copy.id)?.version,
        })),
      })),
      again
    );
  }
  if (choice.kind === "delete-unmanaged-skill") {
    const { name, placementName = name, target: place } = choice.skill;
    if (isUnseen(overview, placementName, place)) return choice;
    const skill = unmanagedSkills.find(
      (other) =>
        other.name === choice.skill.name &&
        other.target.id === choice.skill.target.id
    );
    return skill && { ...choice, skill };
  }
  const skill = skills.find(({ name }) => name === choice.skill.name);
  if (!skill) return undefined;
  switch (choice.kind) {
    case "remove-from-library":
      return choice;
    case "resolve-edits": {
      const copies = choice.copies.filter(
        (copy) => copyIn(skill, copy) === "modified"
      );
      return copies.length ? { ...choice, skill, copies } : undefined;
    }
    case "turn-off-edited":
      return target && copyIn(skill, target) === "modified"
        ? { ...choice, skill, target }
        : undefined;
    case "replace-own-version":
      return target && mayHaveOwnVersion(overview, skill.name, target)
        ? { ...choice, skill, target }
        : undefined;
  }
}
