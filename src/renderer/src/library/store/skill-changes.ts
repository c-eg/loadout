import type {
  ActiveTarget,
  FolderVersion,
  LibrarySkill,
  Target,
  TargetReference,
  UnmanagedSkill,
} from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import { useLoadoutBridge } from "../../loadout-bridge";
import { useToasts } from "../../toasts";
import { copyIn, isOn } from "../skill-places";
import {
  describeNotTurnedOn,
  describeRemoved,
  describeStillOn,
} from "./change-messages";
import type { Settled } from "./follow-ups";
import type { LibraryParts } from "./library-parts";

function settledIn(
  places: TargetReference[],
  { name }: LibrarySkill
): Settled[] {
  return places.map((target) => ({ target, skillNames: [name] }));
}

// Changes to one Skill. The change says when it needs a choice, so nothing can
// alter the files between a check and the change itself.
export function useSkillChanges({
  library,
  runChange,
  announceChange,
  completed,
}: LibraryParts) {
  const bridge = useLoadoutBridge();
  const { notify } = useToasts();

  function setSkillActive(
    skill: LibrarySkill,
    target: Target,
    change:
      | { active: true; replacing?: FolderVersion }
      | { active: false; deleting?: FolderVersion }
  ) {
    const again = !!(change.active ? change.replacing : change.deleting);
    void runChange(
      async () => {
        const outcome = await bridge.setSkillActiveInTarget({
          skillName: skill.name,
          targetId: target.id,
          ...change,
        });
        if (outcome.kind !== "changed")
          return {
            question: {
              kind:
                outcome.kind === "modified-copy"
                  ? "turn-off-edited"
                  : "replace-own-version",
              skill,
              target,
              version: outcome.version,
              again,
            },
          };
        announceChange(
          `${skill.name} ${change.active ? "on" : "off"} in ${target.name}.`
        );
        return { settled: settledIn([target], skill) };
      },
      (message) =>
        `Loadout couldn't change ${skill.name} in ${target.name}: ${message}`
    );
  }

  // Leaves alone any copy or folder that would need its own answer.
  function setSkillActiveEverywhere(
    skill: LibrarySkill,
    places: Target[],
    active: boolean
  ) {
    void runChange(
      async () => {
        const { leftAlone } = await bridge.setSkillActiveInTargets({
          skillName: skill.name,
          targetIds: places.map(({ id }) => id),
          active,
        });
        const skipped = leftAlone.map(({ target }) => target);
        const changed = places.filter(
          (place) => !skipped.some(({ id }) => id === place.id)
        );
        if (changed.length)
          announceChange(
            `${skill.name} ${active ? "on" : "off"} in ${countLabel(changed.length, "AI tool")}.`
          );
        if (skipped.length)
          notify({
            id: `skipped:${skill.name}`,
            kind: "info",
            message: active
              ? describeNotTurnedOn(skill, leftAlone)
              : describeStillOn(skill, skipped),
          });
        return { settled: settledIn(changed, skill) };
      },
      (message) => `Loadout couldn't change ${skill.name}: ${message}`
    );
  }

  function replaceEdits(skill: LibrarySkill, copy: ActiveTarget) {
    void runChange(
      async () => {
        const outcome = await bridge.restoreTargetCopy({
          skillName: skill.name,
          targetId: copy.id,
          replacing: copy.version,
        });
        if (outcome.kind !== "changed") {
          const { version } = outcome;
          return {
            question: {
              kind: "resolve-edits",
              skill,
              copy: { ...copy, version },
              again: true,
            },
          };
        }
        // The user may have deleted it by now, or undone the edits.
        if (isOn(outcome.skill, copy))
          completed(
            `Replaced ${skill.name} in ${copy.name} with the version in your Library.`
          );
        return { settled: settledIn([copy], skill) };
      },
      (message) =>
        `Loadout couldn't replace ${skill.name} in ${copy.name}: ${message}`
    );
  }

  function keepEdits(skill: LibrarySkill, copy: ActiveTarget) {
    void runChange(
      async () => {
        const kept = await bridge.stopManagingTargetCopy({
          skillName: skill.name,
          targetId: copy.id,
        });
        if (!copyIn(kept, copy))
          completed(
            `Kept the edits to ${skill.name} in ${copy.name}. Loadout no longer updates that copy.`
          );
        return { settled: settledIn([copy], skill) };
      },
      (message) =>
        `Loadout couldn't keep the edits to ${skill.name}: ${message}`
    );
  }

  function removeFromLibrary(skill: LibrarySkill) {
    void runChange(
      async () => {
        const { keptModifiedCopies } = await bridge.removeSkillFromLibrary(
          skill.name,
          skill.activeTargets
            .filter(({ copy }) => copy === "synced")
            .map(({ id }) => id)
        );
        completed(describeRemoved(skill, keptModifiedCopies));
        return { settled: settledIn(library.targets.value, skill) };
      },
      (message) =>
        `Loadout couldn't remove ${skill.name} from your Library: ${message}`
    );
  }

  // Asks first, about the folder as it is at that moment.
  function deleteUnmanagedSkill(
    skill: UnmanagedSkill,
    agreedVersion?: FolderVersion
  ) {
    const { name, placementName = name, target } = skill;
    void runChange(
      async () => {
        const outcome = await bridge.removeUnmanagedSkill({
          targetId: target.id,
          name,
          agreedVersion,
        });
        if (outcome.kind !== "removed")
          return {
            question: {
              kind: "delete-unmanaged-skill",
              skill,
              version: outcome.version,
              again: agreedVersion !== undefined,
            },
          };
        completed(`Deleted ${name} from ${target.name}.`);
        return { settled: [{ target, skillNames: [placementName] }] };
      },
      (message) =>
        `Loadout couldn't delete ${name} from ${target.name}: ${message}`
    );
  }

  return {
    setSkillActive,
    setSkillActiveEverywhere,
    replaceEdits,
    keepEdits,
    removeFromLibrary,
    deleteUnmanagedSkill,
  };
}
