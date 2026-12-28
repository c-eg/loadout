import type {
  ActiveTarget,
  FolderVersion,
  LibrarySkill,
  Target,
  TargetReference,
  UnmanagedSkill,
} from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import type { KeepOrReplaceAnswer } from "../../KeepOrReplace.vue";
import { useLoadoutBridge } from "../../loadout-bridge";
import { useToasts } from "../../toasts";
import { copyIn, isOn } from "../skill-places";
import {
  describeNotTurnedOn,
  describeRemoved,
  describeResolved,
  describeStillOn,
} from "./change-messages";
import type { Settled } from "./follow-ups";
import type { LibraryParts } from "./library-parts";

// What to do with a Skill's modified copy in one AI tool.
export interface EditsAnswer {
  copy: ActiveTarget;
  answer: KeepOrReplaceAnswer;
}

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
  followUps,
  reread,
  runChange,
  announceChange,
  completed,
}: LibraryParts) {
  const bridge = useLoadoutBridge();
  const { notify } = useToasts();

  function setSkillActive(
    skill: LibrarySkill,
    target: Target,
    active: boolean,
    agreedVersion?: FolderVersion
  ) {
    void runChange(
      async () => {
        const outcome = await bridge.setSkillActiveInTarget({
          skillName: skill.name,
          targetId: target.id,
          active,
          agreedVersion,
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
            },
          };
        announceChange(
          `${skill.name} ${active ? "on" : "off"} in ${target.name}.`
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

  // Each AI tool has its own answer. If the files in one have changed since, the
  // others still get theirs, and only that one is asked about again.
  function resolveEdits(skill: LibrarySkill, answers: EditsAnswer[]) {
    let action = "";
    void runChange(
      async () => {
        const kept: ActiveTarget[] = [];
        const replaced: ActiveTarget[] = [];
        const resolved: ActiveTarget[] = [];
        const changed: ActiveTarget[] = [];
        try {
          for (const { copy, answer } of answers) {
            const place = { skillName: skill.name, targetId: copy.id };
            // The user may have deleted it by now, or undone the edits.
            if (answer === "keep") {
              action = `keep the modified copy of ${skill.name} in ${copy.name}`;
              const now = await bridge.stopManagingTargetCopy(place);
              if (!copyIn(now, copy)) kept.push(copy);
            } else {
              action = `replace ${skill.name} in ${copy.name}`;
              const outcome = await bridge.restoreTargetCopy({
                ...place,
                agreedVersion: copy.version,
              });
              if (outcome.kind !== "changed") {
                changed.push({ ...copy, version: outcome.version });
                continue;
              }
              if (isOn(outcome.skill, copy)) replaced.push(copy);
            }
            resolved.push(copy);
          }
        } finally {
          // Even if another one failed.
          followUps.settle(settledIn(resolved, skill));
          const message = describeResolved(skill, kept, replaced);
          if (message) completed(message);
        }
        if (!changed.length) return { settled: [] };
        if (resolved.length) await reread();
        return { question: { kind: "resolve-edits", skill, copies: changed } };
      },
      (message) => `Loadout couldn't ${action}: ${message}`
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
    resolveEdits,
    removeFromLibrary,
    deleteUnmanagedSkill,
  };
}

export type SkillChanges = ReturnType<typeof useSkillChanges>;
