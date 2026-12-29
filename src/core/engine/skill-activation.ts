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
import type { LibraryTurn } from "../library/library-turns";
import type { SkillChange } from "../library/skill-change";
import { lookAtCopy, planNewCopy, removeCopy } from "../targets/target-copy";

interface Activation {
  skill: ManagedSkill;
  target: Target;
  // The Unmanaged Skill the user agreed to replace there.
  agreed?: FolderVersion;
}

// A Missing copy counts as off, so turning the Skill on puts it back.
export async function isOnIn(
  skill: ManagedSkill,
  target: Target
): Promise<boolean> {
  return (
    isPlacedIn(skill, target.id) &&
    (await lookAtCopy(skill, target)).state !== "missing"
  );
}

/** Groups the copies into one change and leaves conflicts for the user. */
export async function turnOn(
  turn: LibraryTurn,
  activations: Activation[]
): Promise<{ turnedOn: Activation[]; leftAlone: PlacementConflict[] }> {
  const changes = new Map<string, SkillChange>();
  const turnedOn: Activation[] = [];
  const leftAlone: PlacementConflict[] = [];

  for (const activation of activations) {
    const { skill, target, agreed } = activation;

    if (await isOnIn(skill, target)) {
      continue;
    }

    const plan = await planNewCopy(target, skill.name, agreed, skill);

    if (plan.conflict) {
      leftAlone.push(plan.conflict);
      continue;
    }

    const change = changes.get(skill.name) ?? {
      skill,
      files: await turn.readLibraryCopy(skill),
      copies: [],
    };
    change.copies.push({ target, mode: plan.mode });
    changes.set(skill.name, change);
    turnedOn.push(activation);
  }

  if (changes.size) {
    await turn.place([...changes.values()]);
  }

  return { turnedOn, leftAlone };
}

export async function turnOff(
  turn: LibraryTurn,
  skills: ManagedSkill[],
  target: Target
): Promise<Pick<TargetCleanup, "removedSkills" | "keptModifiedCopies">> {
  // A Missing copy is only taken off the record. There is nothing to remove.
  const removedSkills: string[] = [];
  const keptModifiedCopies: string[] = [];

  for (const skill of skills) {
    if (!isPlacedIn(skill, target.id)) {
      continue;
    }

    const outcome = await removeCopy(skill, target);

    if (outcome === "kept") {
      keptModifiedCopies.push(skill.name);
      continue;
    }

    await turn.removePlacement(skill.name, target.id);

    if (outcome === "removed") {
      removedSkills.push(skill.name);
    }
  }

  return { removedSkills, keptModifiedCopies };
}
