import { join } from "node:path";
import { gitHubSourceUrl } from "../../shared/source-location";
import type {
  CoreEngine,
  SkillTargetOutcome,
  SkillTargetsOutcome,
  Target,
  TargetCopyReference,
} from "../api";
import {
  isPlacedIn,
  type ManagedSkill,
} from "../library/library-manifest-file";
import type { LibraryTurn } from "../library/library-turns";
import { removeSkillFolder } from "../skills/skill-folder";
import {
  askAboutModifiedCopy,
  lookAtCopy,
  planReplacing,
  removeCopy,
} from "../targets/target-copy";
import {
  listEnabledTargets,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { requireSkill, type EngineContext } from "./engine-context";
import { turnOff, turnOn } from "./skill-activation";

async function requireSkillAndTarget(
  { skillName, targetId }: TargetCopyReference,
  turn: LibraryTurn
): Promise<{ skill: ManagedSkill; target: Target }> {
  const target = await turn.requireTarget(targetId);

  return { skill: requireSkill(turn.manifest, skillName), target };
}

export function createSkillOperations({
  turns,
  libraryUpdates,
  fullSearches,
  describer,
  openExternal,
}: EngineContext): Pick<
  CoreEngine,
  | "openSkillSource"
  | "setSkillActiveInTarget"
  | "setSkillActiveInTargets"
  | "restoreTargetCopy"
  | "stopManagingTargetCopy"
  | "removeSkillFromLibrary"
> {
  async function describeChange(
    { name }: ManagedSkill,
    snapshot: TargetSnapshot
  ): Promise<SkillTargetOutcome> {
    return {
      kind: "changed",
      skill: await describer.describeSkill(name, snapshot),
    };
  }

  return {
    async openSkillSource(skillName) {
      const { source } = requireSkill(await turns.readManifest(), skillName);
      const url = gitHubSourceUrl(source);

      if (!url) {
        throw new Error("This Skill has no valid GitHub Source.");
      }

      await openExternal(url);
    },

    setSkillActiveInTarget(change) {
      return turns.changeLibrary(async (turn) => {
        const { skill, target } = await requireSkillAndTarget(change, turn);
        const agreed = change.agreedVersion;

        if (change.active) {
          const {
            leftAlone: [conflict],
          } = await turnOn(turn, [{ skill, target, agreed }]);

          if (conflict?.kind === "blocked") {
            throw new Error(conflict.explanation);
          }

          return conflict
            ? { kind: "unmanaged-skill", version: conflict.version }
            : describeChange(skill, turn);
        }

        if (!isPlacedIn(skill, target.id)) {
          return describeChange(skill, turn);
        }

        if ((await removeCopy(skill, target, agreed)) === "kept") {
          return askAboutModifiedCopy(skill, target);
        }

        await turn.removePlacement(skill.name, target.id);

        return describeChange(skill, turn);
      });
    },

    setSkillActiveInTargets({ skillName, targetIds, active }) {
      return turns.changeLibrary(async (turn) => {
        const targets: Target[] = [];

        for (const id of new Set(targetIds)) {
          targets.push(await turn.requireTarget(id));
        }

        const skill = requireSkill(turn.manifest, skillName);

        if (active) {
          const { turnedOn, leftAlone } = await turnOn(
            turn,
            targets.map((target) => ({ skill, target }))
          );

          return {
            changed: turnedOn.map(({ target }) => target.id),
            leftAlone,
          };
        }

        const outcome: SkillTargetsOutcome = { changed: [], leftAlone: [] };

        for (const target of targets) {
          const { keptModifiedCopies } = await turnOff(turn, [skill], target);
          const { id, name } = target;

          if (keptModifiedCopies.length) {
            outcome.leftAlone.push({
              kind: "modified-copy",
              skillName,
              target: { id, name },
            });
          } else {
            outcome.changed.push(id);
          }
        }

        return outcome;
      });
    },

    restoreTargetCopy(restore) {
      return turns.changeLibrary(async (turn) => {
        const { skill, target } = await requireSkillAndTarget(restore, turn);
        const copy = await lookAtCopy(skill, target);
        // Without its edits, there is nothing left to replace. A copy deleted
        // since stays off.
        const replaced = copy.state === "modified";

        if (replaced) {
          const agreed = restore.agreedVersion;
          const mode = planReplacing(skill, target, copy, agreed);

          if (!mode) {
            return askAboutModifiedCopy(skill, target);
          }

          const files = await turn.readLibraryCopy(skill);
          await turn.place([{ skill, files, copies: [{ target, mode }] }]);
        }

        return {
          kind: "changed",
          skill: await describer.describeSkill(skill.name, turn),
          replaced,
        };
      });
    },

    stopManagingTargetCopy(copy) {
      return turns.changeLibrary(async (turn) => {
        const { skill, target } = await requireSkillAndTarget(copy, turn);

        // A copy whose edits are gone is like any other again.
        if ((await lookAtCopy(skill, target)).state === "modified") {
          await turn.removePlacement(skill.name, target.id);
        }

        return describer.describeSkill(skill.name, turn);
      });
    },

    removeSkillFromLibrary(skillName, expectedTargetIds) {
      function isUnexpected({ id }: Target) {
        return expectedTargetIds?.includes(id) === false;
      }

      return turns.changeLibrary(async (turn) => {
        const skill = requireSkill(turn.manifest, skillName);
        const placedTargets = (await listEnabledTargets(turn)).filter(
          (target) => isPlacedIn(skill, target.id)
        );

        for (const target of placedTargets) {
          if (
            isUnexpected(target) &&
            (await lookAtCopy(skill, target)).state === "synced"
          ) {
            throw new Error(
              `That would now delete its copy in ${target.name} too. Check where it's on and try again.`
            );
          }
        }

        const keptModifiedCopies = [];

        for (const target of placedTargets) {
          // A copy that came back meanwhile isn't one the user agreed to delete.
          const isKept = isUnexpected(target)
            ? (await lookAtCopy(skill, target)).state === "modified"
            : (await removeCopy(skill, target)) === "kept";

          if (isKept) {
            keptModifiedCopies.push({ id: target.id, name: target.name });
          }
        }

        await turn.removeSkill(skill.name);
        (await libraryUpdates).forget(skill.name);
        await fullSearches.afterRemoving(skill, turn.manifest);
        await removeSkillFolder(join(turns.libraryFolder, skill.name));

        return { keptModifiedCopies };
      });
    },
  };
}
