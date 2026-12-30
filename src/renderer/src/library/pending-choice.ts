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
  isModified,
  isUnseen,
  mayHaveOwnVersion,
  modifiedIn,
  namesOn,
} from "./skill-targets";
import { hasAvailableUpdate, type UpdatableSkill } from "./skill-status";

export type PendingChoice = (
  | {
      kind: "replace-own-version";
      skill: LibrarySkill;
      target: Target;
      version: FolderVersion;
    }
  | {
      kind: "turn-off-modified";
      skill: LibrarySkill;
      target: Target;
      version: FolderVersion;
    }
  | { kind: "resolve-modified"; skill: LibrarySkill; copies: ActiveTarget[] }
  | { kind: "update-modified"; skill: UpdatableSkill }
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
  | { kind: "stop-managing"; target: Target; skillNames: string[] }
) & {
  /** The user needs to review a change to the files or the proposed update. */
  again?: boolean;
};

/** Asks before updating any Skill in a batch with Modified copies. */
export function askAboutUpdating(
  skills: UpdatableSkill[],
  again?: boolean
): PendingChoice | undefined {
  const [skill, ...others] = skills;

  if (!skill || !skills.some(isModified)) {
    return undefined;
  }

  return others.length
    ? { kind: "update-all", skills, again }
    : { kind: "update-modified", skill, again };
}

type ChoiceOf<Kind extends PendingChoice["kind"]> = Extract<
  PendingChoice,
  { kind: Kind }
>;

function reviseTurningOff(
  choice: ChoiceOf<"stop-managing" | "turn-off-skills">,
  skills: LibrarySkill[],
  target: Target
): PendingChoice | undefined {
  const now =
    choice.kind === "stop-managing"
      ? namesOn(skills, target)
      : skills
          .filter((skill) => copyIn(skill, target) === "synced")
          .map(({ name }) => name);
  const skillNames = now.filter((name) => choice.skillNames.includes(name));

  return skillNames.length ? { ...choice, target, skillNames } : undefined;
}

function reviseUpdating(
  choice: ChoiceOf<"update-all" | "update-modified">,
  skills: LibrarySkill[]
): PendingChoice | undefined {
  const asked = choice.kind === "update-all" ? choice.skills : [choice.skill];
  let { again } = choice;
  const now = skills.filter(hasAvailableUpdate).flatMap((skill) => {
    const before = asked.find(({ name }) => name === skill.name);

    if (!before) {
      return [];
    }

    again ||= before.update.commitSha !== skill.update.commitSha;

    return [{ skill, before }];
  });

  // Edits the user wasn't asked about have no version, so no answer covers them.
  return askAboutUpdating(
    now.map(({ skill, before }) => ({
      ...skill,
      activeTargets: skill.activeTargets.map((copy) => ({
        ...copy,
        version: modifiedIn(before).find(({ id }) => id === copy.id)?.version,
      })),
    })),
    again
  );
}

function reviseDeleting(
  choice: ChoiceOf<"delete-unmanaged-skill">,
  overview: LibraryOverview
): PendingChoice | undefined {
  const { name, placementName = name, target } = choice.skill;

  if (isUnseen(overview, placementName, target)) {
    return choice;
  }

  const skill = overview.unmanagedSkills.find(
    (other) => other.name === name && other.target.id === target.id
  );

  return skill && { ...choice, skill };
}

/**
 * Updates a pending question after a refresh, dropping it if it no longer
 * applies. Answers about copies remain tied to the versions shown.
 */
export function reviseChoice(
  choice: PendingChoice,
  overview: LibraryOverview
): PendingChoice | undefined {
  const { skills, targets } = overview;
  const target =
    "target" in choice
      ? targets.find(({ id, enabled }) => enabled && id === choice.target.id)
      : undefined;

  if (choice.kind === "stop-managing" || choice.kind === "turn-off-skills") {
    return target && reviseTurningOff(choice, skills, target);
  }

  if (choice.kind === "update-all" || choice.kind === "update-modified") {
    return reviseUpdating(choice, skills);
  }

  if (choice.kind === "delete-unmanaged-skill") {
    return reviseDeleting(choice, overview);
  }

  const skill = skills.find(({ name }) => name === choice.skill.name);

  if (!skill) {
    return undefined;
  }

  switch (choice.kind) {
    case "remove-from-library":
      return choice;
    case "resolve-modified": {
      const copies = choice.copies.filter(
        (copy) => copyIn(skill, copy) === "modified"
      );

      return copies.length ? { ...choice, skill, copies } : undefined;
    }
    case "turn-off-modified":
      return target && copyIn(skill, target) === "modified"
        ? { ...choice, skill, target }
        : undefined;
    case "replace-own-version":
      return target && mayHaveOwnVersion(overview, skill.name, target)
        ? { ...choice, skill, target }
        : undefined;
  }
}
