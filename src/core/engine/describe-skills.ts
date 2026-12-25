import { join } from "node:path";
import type { ActiveTarget, LibrarySkill, Target } from "../api";
import {
  isPlacedIn,
  type ManagedSkill,
} from "../library/library-manifest-file";
import type { LibraryTurns } from "../library/library-turns";
import type { LibraryUpdates } from "../library/skill-updates";
import { builtInTargetPresets } from "../targets/built-in-target-presets";
import { reviewedVersion } from "../targets/placement-check";
import { checkPlacedCopy } from "../targets/target-copies";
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
        const copy = await checkPlacedCopy(skill, target);
        if (copy !== "modified") return { id, name, copy };
        const folder = join(target.skillsFolder, skill.name);
        const version = await reviewedVersion(folder, skill);
        return { id, name, copy, ...(version && { version }) };
      })
  );
}

// Turns the Library's records into what the user sees of each Skill.
export function createSkillDescriber(
  { readManifest }: LibraryTurns,
  libraryUpdates: Promise<LibraryUpdates>
) {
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
    // A change writes the manifest, not the snapshot it started from.
    async describeChangedSkill(
      skillName: string,
      snapshot: TargetSnapshot
    ): Promise<LibrarySkill> {
      const [skill] = await describeSkills(
        [requireSkill(await readManifest(), skillName)],
        await listEnabledTargets(snapshot)
      );
      return skill!;
    },
  };
}

export type SkillDescriber = ReturnType<typeof createSkillDescriber>;
