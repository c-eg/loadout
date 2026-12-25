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
import type { LibraryWriter } from "../library/library-turns";
import { removeSkillFolder } from "../skills/skill-folder";
import { replaceAsReviewed } from "../targets/placement-check";
import {
  checkPlacedCopy,
  removeTargetCopy,
  requireEditsVersion,
} from "../targets/target-copies";
import {
  listEnabledTargets,
  requireEnabledTarget,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { requireSkill, type EngineContext } from "./engine-context";
import { planLibraryCopy, turnOff, turnOn } from "./skill-placement";

async function resolveSkillInTarget(
  { skillName, targetId }: TargetCopyReference,
  snapshot: TargetSnapshot,
  library: LibraryWriter
): Promise<{ skill: ManagedSkill; target: Target }> {
  const target = await requireEnabledTarget(targetId, snapshot);
  await library.catchUp(target);
  return { skill: requireSkill(snapshot.manifest, skillName), target };
}

// One Skill in the Library, and its copies in each AI tool.
export function createSkillOperations({
  turns,
  libraryUpdates,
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
      skill: await describer.describeChangedSkill(name, snapshot),
    };
  }

  return {
    async openSkillSource(skillName) {
      const { source } = requireSkill(await turns.readManifest(), skillName);
      const url = gitHubSourceUrl(source);
      if (!url) throw new Error("This Skill has no valid GitHub Source.");
      await openExternal(url);
    },

    setSkillActiveInTarget(change) {
      return turns.changeLibrary(async (snapshot, library) => {
        const { skill, target } = await resolveSkillInTarget(
          change,
          snapshot,
          library
        );
        if (change.active) {
          const {
            leftAlone: [conflict],
          } = await turnOn(
            [{ skill, target, agreedVersion: change.replacing }],
            library
          );
          if (conflict?.kind === "blocked")
            throw new Error(conflict.explanation);
          return conflict
            ? { kind: "unmanaged-skill", version: conflict.version }
            : describeChange(skill, snapshot);
        }
        if (!isPlacedIn(skill, target.id))
          return describeChange(skill, snapshot);
        const outcome = await removeTargetCopy(skill, target, change.deleting);
        if (outcome === "kept")
          return {
            kind: "modified-copy",
            version: await requireEditsVersion(skill, target),
          };
        await library.removePlacement(skill.name, target.id);
        return describeChange(skill, snapshot);
      });
    },

    setSkillActiveInTargets({ skillName, targetIds, active }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const skill = requireSkill(snapshot.manifest, skillName);
        const targets = await Promise.all(
          [...new Set(targetIds)].map((id) =>
            requireEnabledTarget(id, snapshot)
          )
        );
        for (const target of targets) await library.catchUp(target);
        if (active) {
          const { turnedOn, leftAlone } = await turnOn(
            targets.map((target) => ({ skill, target })),
            library
          );
          return {
            changed: turnedOn.map(({ target }) => target.id),
            leftAlone,
          };
        }
        const outcome: SkillTargetsOutcome = { changed: [], leftAlone: [] };
        for (const target of targets) {
          const { keptModifiedCopies } = await turnOff(
            [skill],
            target,
            library
          );
          const { id, name } = target;
          if (keptModifiedCopies.length)
            outcome.leftAlone.push({
              kind: "modified-copy",
              skillName,
              target: { id, name },
            });
          else outcome.changed.push(id);
        }
        return outcome;
      });
    },

    restoreTargetCopy(restore) {
      return turns.changeLibrary(async (snapshot, library) => {
        const { skill, target } = await resolveSkillInTarget(
          restore,
          snapshot,
          library
        );
        // Without its edits, there is nothing left to replace. A copy deleted
        // since stays off.
        if ((await checkPlacedCopy(skill, target)) === "modified") {
          const version = await requireEditsVersion(skill, target);
          if (version !== restore.replacing)
            return { kind: "modified-copy", version };
          const { copy, placed } = await planLibraryCopy(
            skill,
            target,
            replaceAsReviewed(target, skill.name, version, skill),
            library
          );
          await library.place([copy], [placed]);
        }
        return describeChange(skill, snapshot);
      });
    },

    stopManagingTargetCopy(copy) {
      return turns.changeLibrary(async (snapshot, library) => {
        const { skill, target } = await resolveSkillInTarget(
          copy,
          snapshot,
          library
        );
        // A copy whose edits are gone is like any other again.
        if ((await checkPlacedCopy(skill, target)) === "modified")
          await library.removePlacement(skill.name, target.id);
        return describer.describeChangedSkill(skill.name, snapshot);
      });
    },

    removeSkillFromLibrary(skillName, expectedTargetIds) {
      const isUnexpected = ({ id }: Target) =>
        expectedTargetIds?.includes(id) === false;
      return turns.changeLibrary(async (snapshot, library) => {
        const skill = requireSkill(snapshot.manifest, skillName);
        const placedTargets = (await listEnabledTargets(snapshot)).filter(
          (target) => isPlacedIn(skill, target.id)
        );
        for (const target of placedTargets)
          if (
            isUnexpected(target) &&
            (await checkPlacedCopy(skill, target)) === "synced"
          )
            throw new Error(
              `That would now delete its copy in ${target.name} too. Check where it's on and try again.`
            );
        const keptModifiedCopies = [];
        for (const target of placedTargets) {
          // A copy that came back meanwhile isn't one the user agreed to delete.
          const isKept = isUnexpected(target)
            ? (await checkPlacedCopy(skill, target)) === "modified"
            : (await removeTargetCopy(skill, target)) === "kept";
          if (isKept)
            keptModifiedCopies.push({ id: target.id, name: target.name });
        }
        await library.removeSkill(skill.name);
        (await libraryUpdates).forget(skill.name);
        await removeSkillFolder(join(turns.libraryFolder, skill.name));
        return { keptModifiedCopies };
      });
    },
  };
}
