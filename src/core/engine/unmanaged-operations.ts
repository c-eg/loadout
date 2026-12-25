import { dirname } from "node:path";
import type {
  CoreEngine,
  UnmanagedSkill,
  UnmanagedSkillReference,
} from "../api";
import { removeFolderIf } from "../skills/remove-folder";
import { isSkillFolder } from "../skills/skill-folder";
import { isAsReviewed, reviewedVersion } from "../targets/placement-check";
import {
  requireEnabledTarget,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { findUnmanagedSkills } from "../targets/unmanaged-skills";
import type { EngineContext } from "./engine-context";

async function findUnmanagedSkill(
  { targetId, name }: UnmanagedSkillReference,
  snapshot: TargetSnapshot
): Promise<UnmanagedSkill> {
  const target = await requireEnabledTarget(targetId, snapshot);
  const { skills } = await findUnmanagedSkills(target, snapshot.manifest);
  const skill = skills.find((candidate) => candidate.name === name);
  if (!skill) {
    throw new Error(
      `${target.name} has no Skill named ${name} from outside Loadout.`
    );
  }
  return skill;
}

// Skills that were added outside Loadout.
export function createUnmanagedOperations({
  turns,
  fileManager,
}: EngineContext): Pick<
  CoreEngine,
  "openUnmanagedSkillFolder" | "removeUnmanagedSkill"
> {
  return {
    async openUnmanagedSkillFolder(reference) {
      const { folder } = await turns.withTargets((snapshot) =>
        findUnmanagedSkill(reference, snapshot)
      );
      await fileManager.openFolder(folder);
    },

    removeUnmanagedSkill({ agreedVersion, ...reference }) {
      return turns.withTargets(async (snapshot) => {
        const { name, folder } = await findUnmanagedSkill(reference, snapshot);
        if (agreedVersion !== undefined) {
          const outcome = await removeFolderIf(dirname(folder), name, (found) =>
            isAsReviewed(found, agreedVersion)
          );
          if (outcome !== "kept") return { kind: "removed" };
          // Then there is no Skill left to ask about.
          if (!(await isSkillFolder(folder)))
            throw new Error(
              `Something was saved in ${folder} as Loadout deleted it. That file is still there.`
            );
        }
        const version = await reviewedVersion(folder);
        if (version === undefined)
          throw new Error(
            `Loadout can't read everything in ${folder}, so it won't delete it. Delete that folder yourself instead.`
          );
        return { kind: "unmanaged-skill", version };
      });
    },
  };
}
