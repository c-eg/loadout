import type { Target } from "../api";
import { IncompleteRecoveryError } from "../skills/folder-contents";
import type { SkillFolderPlacementMode } from "../skills/place-skill-folder";
import { UnstorableSkillError } from "../skills/write-skill-files";
import type { SkillFile } from "../sources/source-adapter";
import { checkPlacedCopy, updateTargetCopy } from "../targets/target-copies";
import {
  findDataFolderClash,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { placementIn, type ManagedSkill } from "./library-manifest-file";
import type { PlannedCopy } from "./place-copies";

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
    if (!placement) continue;
    const { treeSha = skill.source.treeSha } = placement;
    if (
      placement.contentHash === skill.contentHash &&
      treeSha === skill.source.treeSha
    )
      continue;
    if ((await checkPlacedCopy(skill, target)) !== "synced") continue;
    const mode = updateTargetCopy(skill.name, { ...placement });
    found.push({ skill, mode });
  }
  return found;
}

interface CatchUpOptions {
  place(copies: PlannedCopy[], skills: ManagedSkill[]): Promise<void>;
  readLibraryCopy(skill: ManagedSkill): Promise<SkillFile[]>;
  warn(message: string): void;
}

// Brings the copies in an AI tool up to date after Loadout wasn't managing it.
export function createCatchUp({
  place,
  readLibraryCopy,
  warn,
}: CatchUpOptions) {
  // Copies that couldn't catch up at the last look, by Target and Skill.
  const stuck = new Set<string>();

  async function planCatchUp({ skill, mode }: OutdatedCopy, target: Target) {
    return {
      targetId: target.id,
      parentFolder: target.skillsFolder,
      skillName: skill.name,
      files: await readLibraryCopy(skill),
      mode,
    } satisfies PlannedCopy;
  }

  // Returns whether any copies stay as placed until a later look. One of them
  // never stops the others, or the Library from opening. During a data folder
  // clash nothing changes, and a later look catches the Target up.
  async function catchUp(
    snapshot: TargetSnapshot,
    target: Target
  ): Promise<boolean> {
    if (findDataFolderClash(snapshot)) return false;
    // The ones that were stuck go last, so they can't keep the others waiting at
    // every look.
    const key = ({ skill }: OutdatedCopy) => `${target.id}/${skill.name}`;
    const all = await findOutdated(snapshot, target);
    let isAnyLeft = false;
    let stuckMs = 0;
    for (const outdated of [
      ...all.filter((copy) => !stuck.has(key(copy))),
      ...all.filter((copy) => stuck.has(key(copy))),
    ]) {
      if (stuckMs > stuckLimitMs) return true;
      const { skill } = outdated;
      const startedAt = Date.now();
      try {
        await place([await planCatchUp(outdated, target)], [skill]);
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
        // Edited just now, so it is left alone like any other edited copy.
        if ((await checkPlacedCopy(skill, target)) === "synced")
          isAnyLeft = true;
      }
    }
    return isAnyLeft;
  }

  // For a choice that is undone if this fails, so all of them change or none.
  // Only a Skill the Target's drive can't keep is left out, for a later look to
  // mention.
  async function catchUpTogether(snapshot: TargetSnapshot, target: Target) {
    if (findDataFolderClash(snapshot)) return;
    let plans: { skill: ManagedSkill; copy: PlannedCopy }[] = [];
    for (const outdated of await findOutdated(snapshot, target))
      plans.push({
        skill: outdated.skill,
        copy: await planCatchUp(outdated, target),
      });
    while (plans.length > 0) {
      try {
        return await place(
          plans.map(({ copy }) => copy),
          plans.map(({ skill }) => skill)
        );
      } catch (error) {
        if (!(error instanceof UnstorableSkillError)) throw error;
        plans = plans.filter(({ skill }) => skill.name !== error.skillName);
      }
    }
  }

  return { catchUp, catchUpTogether };
}
