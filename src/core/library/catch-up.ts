import type { Target } from "../api";
import { IncompleteRecoveryError } from "../skills/folder-contents";
import type { SkillFolderPlacementMode } from "../skills/place-skill-folder";
import { UnstorableSkillError } from "../skills/write-skill-files";
import { lookAtCopy, planReplacing } from "../targets/target-copy";
import {
  findDataFolderClash,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { placementIn, type ManagedSkill } from "./library-manifest-file";
import type { LibraryTurn } from "./library-turns";
import type { SkillChange } from "./skill-change";

interface OutdatedCopy {
  skill: ManagedSkill;
  mode: SkillFolderPlacementMode;
}

// How long copies that can't catch up may hold up the Library. Windows locks
// take seconds each to give up on. Copies that do catch up take what they need.
const stuckLimitMs = 10_000;

// A disabled, paused or undetected Target keeps its last placement hash.
// Only a copy that still matches that placement can safely catch up with
// the Library once the Target is available again.
async function findOutdated(
  { manifest }: TargetSnapshot,
  target: Target
): Promise<OutdatedCopy[]> {
  const found: OutdatedCopy[] = [];

  for (const skill of manifest.listSkills()) {
    const placement = placementIn(skill, target.id);

    if (!placement) {
      continue;
    }

    const { treeSha = skill.source.treeSha } = placement;

    if (
      placement.contentHash === skill.contentHash &&
      treeSha === skill.source.treeSha
    ) {
      continue;
    }

    const copy = await lookAtCopy(skill, target);
    const mode = copy.state === "synced" && planReplacing(skill, target, copy);

    if (mode) {
      found.push({ skill, mode });
    }
  }

  return found;
}

async function planCatchUp(
  turn: LibraryTurn,
  { skill, mode }: OutdatedCopy,
  target: Target
): Promise<SkillChange> {
  const files = await turn.readLibraryCopy(skill);

  return { skill, files, copies: [{ target, mode }] };
}

/** Catches up outdated copies when Loadout resumes managing an AI tool. */
export function createCatchUp(warn: (message: string) => void) {
  // Copies that couldn't catch up at the last look, by Target and Skill.
  const stuck = new Set<string>();

  // Returns whether any copies stay as placed until a later look. One of them
  // never stops the others, or the Library from opening. During a data folder
  // clash nothing changes, and a later look catches the Target up.
  async function catchUp(turn: LibraryTurn, target: Target): Promise<boolean> {
    if (findDataFolderClash(turn)) {
      return false;
    }

    // The ones that were stuck go last, so they can't keep the others waiting at
    // every look.
    function key({ skill }: OutdatedCopy) {
      return `${target.id}/${skill.name}`;
    }

    const all = await findOutdated(turn, target);
    let isAnyLeft = false;
    let stuckMs = 0;

    for (const outdated of [
      ...all.filter((copy) => !stuck.has(key(copy))),
      ...all.filter((copy) => stuck.has(key(copy))),
    ]) {
      if (stuckMs > stuckLimitMs) {
        return true;
      }

      const { skill } = outdated;
      const startedAt = Date.now();

      try {
        await turn.place([await planCatchUp(turn, outdated, target)]);
        stuck.delete(key(outdated));
      } catch (error) {
        stuckMs += Date.now() - startedAt;
        stuck.add(key(outdated));

        if (error instanceof IncompleteRecoveryError) {
          warn(
            `Loadout couldn't bring ${skill.name} up to date in ${target.name}. ${error.message}`
          );
          continue;
        }

        // Modified just now, so it is left alone like any other Modified copy.
        if ((await lookAtCopy(skill, target)).state === "synced") {
          isAnyLeft = true;
        }
      }
    }

    return isAnyLeft;
  }

  return catchUp;
}

// For a choice that is undone if this fails, so all of them change or none.
// Only a Skill the Target's drive can't keep is left out, for a later look to
// mention.
export async function catchUpTogether(
  turn: LibraryTurn,
  target: Target
): Promise<void> {
  if (findDataFolderClash(turn)) {
    return;
  }

  let changes: SkillChange[] = [];

  for (const outdated of await findOutdated(turn, target)) {
    changes.push(await planCatchUp(turn, outdated, target));
  }

  while (changes.length > 0) {
    try {
      return await turn.place(changes);
    } catch (error) {
      if (!(error instanceof UnstorableSkillError)) {
        throw error;
      }

      changes = changes.filter(({ skill }) => skill.name !== error.skillName);
    }
  }
}
