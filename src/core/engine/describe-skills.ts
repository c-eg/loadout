import type { ActiveTarget, LibrarySkill, Target } from "../api";
import {
  isPlacedIn,
  type ManagedSkill,
} from "../library/library-manifest-file";
import type { LibraryUpdates } from "../library/skill-updates";
import { builtInTargetPresets } from "../targets/built-in-target-presets";
import { lookAtCopy } from "../targets/skill-place";
import {
  listEnabledTargets,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { requireSkill } from "./engine-context";

async function describeActiveTargets(
  skill: ManagedSkill,
  enabledTargets: readonly Target[]
): Promise<ActiveTarget[]> {
  return Promise.all(
    builtInTargetPresets
      .filter((preset) => isPlacedIn(skill, preset.id))
      .map(async ({ id, name }): Promise<ActiveTarget> => {
        const target = enabledTargets.find((candidate) => candidate.id === id);
        if (!target) return { id, name, copy: "not-checked" };
        const copy = await lookAtCopy(skill, target);
        const version = copy.state === "modified" && copy.version;
        return { id, name, copy: copy.state, ...(version && { version }) };
      })
  );
}

// Turns the Library's records into what the user sees of each Skill.
export function createSkillDescriber(libraryUpdates: Promise<LibraryUpdates>) {
  async function describeSkills(
    skills: ManagedSkill[],
    enabledTargets: readonly Target[]
  ): Promise<LibrarySkill[]> {
    const updates = await libraryUpdates;
    return Promise.all(
      skills.map(async (skill) => {
        const update = updates.summary(skill);
        return {
          name: skill.name,
          description: skill.description,
          source: skill.source,
          ...(update && { update }),
          activeTargets: await describeActiveTargets(skill, enabledTargets),
        };
      })
    );
  }

  return {
    describeSkills,
    async describeSkill(
      skillName: string,
      snapshot: TargetSnapshot
    ): Promise<LibrarySkill> {
      const [skill] = await describeSkills(
        [requireSkill(snapshot.manifest, skillName)],
        await listEnabledTargets(snapshot)
      );
      return skill!;
    },
  };
}

export type SkillDescriber = ReturnType<typeof createSkillDescriber>;
