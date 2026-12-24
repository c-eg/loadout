import type {
  FolderVersion,
  LibraryOverview,
  LibrarySkill,
  Target,
  TargetReference,
  UnmanagedSkill,
} from "../../../shared/loadout-bridge";
import {
  copyIn,
  countOn,
  editsAmong,
  isOn,
  type SkillEdits,
} from "./skill-places";
import { hasAvailableUpdate, type UpdatableSkill } from "./skill-status";

export type PendingChoice =
  | {
      kind: "replace-own-version";
      skill: LibrarySkill;
      target: Target;
      version: FolderVersion;
    }
  | { kind: "turn-off-edited"; skill: LibrarySkill; target: Target }
  | {
      kind: "resolve-edits";
      skill: LibrarySkill;
      targets: TargetReference[];
      // Asked because the user is updating the Skill, which follows.
      updating?: boolean;
    }
  | {
      kind: "update-all";
      skills: UpdatableSkill[];
      edits: SkillEdits[];
    }
  | { kind: "remove-from-library"; skill: LibrarySkill }
  | { kind: "delete-unmanaged-skill"; skill: UnmanagedSkill }
  | { kind: "turn-off-skills"; target: Target; skillNames: string[] }
  | { kind: "stop-managing"; target: Target };

// A question can wait on another screen while things change. This is the same
// question about how they are now, or nothing once it no longer applies.
export function reviseChoice(
  choice: PendingChoice,
  { skills, targets, unmanagedSkills }: LibraryOverview
): PendingChoice | undefined {
  const target =
    "target" in choice
      ? targets.find(({ id, enabled }) => enabled && id === choice.target.id)
      : undefined;
  if (choice.kind === "stop-managing")
    return target && countOn(skills, target)
      ? { ...choice, target }
      : undefined;
  if (choice.kind === "turn-off-skills") {
    if (!target) return undefined;
    const skillNames = skills
      .filter((skill) => copyIn(skill, target) === "synced")
      .map(({ name }) => name)
      .filter((name) => choice.skillNames.includes(name));
    return skillNames.length ? { ...choice, target, skillNames } : undefined;
  }
  if (choice.kind === "update-all") {
    const updatable = skills
      .filter(hasAvailableUpdate)
      .filter(({ name }) => choice.skills.some((skill) => skill.name === name));
    const edits = editsAmong(
      updatable,
      targets.filter(({ enabled }) => enabled)
    );
    return edits.length ? { ...choice, skills: updatable, edits } : undefined;
  }
  if (choice.kind === "delete-unmanaged-skill") {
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
      return { ...choice, skill };
    case "resolve-edits": {
      if (choice.updating && !hasAvailableUpdate(skill)) return undefined;
      const edited = choice.targets.filter(
        (place) => copyIn(skill, place) === "modified"
      );
      return edited.length ? { ...choice, skill, targets: edited } : undefined;
    }
    case "turn-off-edited":
      return target && copyIn(skill, target) === "modified"
        ? { ...choice, skill, target }
        : undefined;
    case "replace-own-version":
      return target && !isOn(skill, target)
        ? { ...choice, skill, target }
        : undefined;
  }
}
