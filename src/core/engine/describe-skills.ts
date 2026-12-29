import type { ActiveTarget, LibrarySkill, Target } from "../api";
import {
  isPlacedIn,
  type ManagedSkill,
} from "../library/library-manifest-file";
import type { LibraryUpdates } from "../library/skill-updates";
import { builtInTargetPresets } from "../targets/built-in-target-presets";
import { lookAtCopy } from "../targets/target-copy";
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

        if (!target) {
          return { id, name, copy: "not-checked" };
        }

        const copy = await lookAtCopy(skill, target);
        const version = copy.state === "modified" && copy.version;

        return { id, name, copy: copy.state, ...(version && { version }) };
      })
  );
}

export function createSkillDescriber(libraryUpdates: Promise<LibraryUpdates>) {
  async function describe(
    skill: ManagedSkill,
    enabledTargets: readonly Target[]
  ): Promise<LibrarySkill> {
    const update = (await libraryUpdates).summary(skill);

    return {
      name: skill.name,
      description: skill.description,
      source: skill.source,
      ...(update && { update }),
      activeTargets: await describeActiveTargets(skill, enabledTargets),
    };
  }

  return {
    describeSkills(
      skills: ManagedSkill[],
      enabledTargets: readonly Target[]
    ): Promise<LibrarySkill[]> {
      return Promise.all(
        skills.map((skill) => describe(skill, enabledTargets))
      );
    },
    async describeSkill(
      skillName: string,
      snapshot: TargetSnapshot
    ): Promise<LibrarySkill> {
      return describe(
        requireSkill(snapshot.manifest, skillName),
        await listEnabledTargets(snapshot)
      );
    },
  };
}

export type SkillDescriber = ReturnType<typeof createSkillDescriber>;
