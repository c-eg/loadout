import { stat } from "node:fs/promises";
import type { CoreEngine, Target } from "../api";
import {
  isPlacedIn,
  type ManagedSkill,
} from "../library/library-manifest-file";
import { isMissingPathError } from "../storage/missing-path";
import {
  describeTarget,
  describeTargets,
  isDetected,
  requireEnabledTarget,
  resolveBuiltInTargets,
  resolveTargetById,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { requireSkill, type EngineContext } from "./engine-context";
import { isOnIn, turnOff, turnOn } from "./skill-placement";

async function groupPlacedSkills(target: Target, snapshot: TargetSnapshot) {
  const on: ManagedSkill[] = [];
  const missing: ManagedSkill[] = [];
  for (const skill of snapshot.manifest.listSkills()) {
    if (!isPlacedIn(skill, target.id)) continue;
    ((await isOnIn(skill, target)) ? on : missing).push(skill);
  }
  return { on, missing };
}

// The OS opener can also launch files. Only hand it an existing directory.
async function requireFolder(path: string) {
  const folder = await stat(path).catch((error: unknown) => {
    if (isMissingPathError(error)) {
      throw new Error(`There's no folder at ${path} yet.`, { cause: error });
    }
    throw error;
  });
  if (!folder.isDirectory()) {
    throw new Error("The path points to a file instead of a folder.");
  }
}

// Which AI tools Loadout manages, and all the Skills in one of them.
export function createTargetOperations({
  host,
  turns,
  targetSettings,
  fileManager,
}: EngineContext): Pick<
  CoreEngine,
  | "listTargets"
  | "openTargetSkillsFolder"
  | "setTargetEnabled"
  | "removeManagedSkillsFromTarget"
  | "turnOnSkills"
  | "turnOffSkills"
> {
  return {
    listTargets() {
      return turns.look(describeTargets);
    },

    async openTargetSkillsFolder(targetId) {
      const entry = resolveTargetById(resolveBuiltInTargets(host), targetId);
      if (!(await isDetected(entry))) {
        throw new Error("This AI tool is no longer detected.");
      }
      const { skillsFolder } = entry.paths;
      await requireFolder(skillsFolder);
      await fileManager.openFolder(skillsFolder);
    },

    setTargetEnabled(targetId, enabled, options) {
      return turns.withTargets(async (snapshot, catchUp) => {
        const entry = resolveTargetById(snapshot.resolvedTargets, targetId);
        const pause = snapshot.clashes.get(entry.preset.id);
        if (pause) {
          throw new Error(pause.explanation);
        }
        if (enabled) {
          if (!(await isDetected(entry))) {
            throw new Error(
              `Loadout can't manage Skills for ${entry.preset.name} because it isn't detected.`
            );
          }
        } else if (options?.onlyIfEmpty) {
          const current = await describeTarget(entry, snapshot);
          for (const skill of snapshot.manifest.listSkills())
            if (await isOnIn(skill, current)) return current;
        }
        const settings = await targetSettings.saveEnabledChoice(
          entry.preset.id,
          enabled
        );
        const target = await describeTarget(entry, { ...snapshot, settings });
        if (target.enabled && !snapshot.settings.isTargetEnabled(target.id)) {
          try {
            await catchUp(target);
          } catch (error) {
            await targetSettings
              .saveEnabledChoice(target.id, false)
              .catch(() => {});
            throw error;
          }
        }
        return target;
      });
    },

    removeManagedSkillsFromTarget({
      targetId,
      disableTarget = false,
      expectedSkills,
    }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        const { on, missing } = await groupPlacedSkills(target, snapshot);
        if (
          expectedSkills &&
          (on.length !== expectedSkills.length ||
            on.some(({ name }) => !expectedSkills.includes(name)))
        ) {
          throw new Error(
            `The Skills in ${target.name} changed while you were deciding. Check them and try again.`
          );
        }
        for (const { name } of missing)
          await library.removePlacement(name, target.id);
        const removal = await turnOff(on, target, library);
        // Modified copies keep their placements, so they stay protected if
        // the Target is enabled again.
        const settings = disableTarget
          ? await targetSettings.saveEnabledChoice(target.id, false)
          : snapshot.settings;
        return {
          target: await describeTarget(
            resolveTargetById(snapshot.resolvedTargets, target.id),
            { ...snapshot, settings }
          ),
          ...removal,
        };
      });
    },

    turnOnSkills({ targetId, skillNames, replacing = [] }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        await library.catchUp(target);
        const { turnedOn, leftAlone } = await turnOn(
          [...new Set(skillNames)].map((name) => ({
            skill: requireSkill(snapshot.manifest, name),
            target,
            agreedVersion: replacing.find(({ skillName }) => skillName === name)
              ?.version,
          })),
          library
        );
        return { turnedOn: turnedOn.map(({ skill }) => skill.name), leftAlone };
      });
    },

    turnOffSkills({ targetId, skillNames }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        const { keptModifiedCopies } = await turnOff(
          snapshot.manifest
            .listSkills()
            .filter(({ name }) => skillNames.includes(name)),
          target,
          library
        );
        return { keptModifiedCopies };
      });
    },
  };
}
