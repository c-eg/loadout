import type {
  CoreEngine,
  Target,
  UnmanagedSkill,
  UnmanagedSkillReference,
} from "../api";
import { removeUnmanagedSkill } from "../targets/skill-place";
import {
  requireEnabledTarget,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { findUnmanagedSkills } from "../targets/unmanaged-skills";
import type { EngineContext } from "./engine-context";

async function findUnmanagedSkill(
  { targetId, name }: UnmanagedSkillReference,
  snapshot: TargetSnapshot
): Promise<{ target: Target; skill: UnmanagedSkill }> {
  const target = await requireEnabledTarget(targetId, snapshot);
  const { skills } = await findUnmanagedSkills(target, snapshot.manifest);
  const skill = skills.find((candidate) => candidate.name === name);
  if (!skill) {
    throw new Error(
      `${target.name} has no Skill named ${name} from outside Loadout.`
    );
  }
  return { target, skill };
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
      const { skill } = await turns.withTargets((snapshot) =>
        findUnmanagedSkill(reference, snapshot)
      );
      await fileManager.openFolder(skill.folder);
    },

    removeUnmanagedSkill({ agreedVersion, ...reference }) {
      return turns.withTargets(async (snapshot) => {
        const { target, skill } = await findUnmanagedSkill(reference, snapshot);
        return removeUnmanagedSkill(target, skill.name, agreedVersion);
      });
    },
  };
}
