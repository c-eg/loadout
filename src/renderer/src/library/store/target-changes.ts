import type { Target } from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import { useLoadoutBridge } from "../../loadout-bridge";
import { useToasts } from "../../toasts";
import { namesOn } from "../skill-targets";
import { describeCleanup } from "./change-messages";
import type { LibraryParts } from "./library-parts";

export function useTargetChanges(
  { library, questions, reread, runChange, announceChange }: LibraryParts,
  targetSettingsSaved: () => void
) {
  const bridge = useLoadoutBridge();
  const { notify } = useToasts();

  // A Skill may have arrived since the count was read, so ask first after all.
  async function askBeforeStopping(target: Target) {
    const { skills } = await reread();
    const skillNames = namesOn(skills, target);

    if (!skillNames.length) {
      throw new Error("Its Skills changed at the same time. Try again.");
    }

    return {
      question: { kind: "stop-managing" as const, target, skillNames },
    };
  }

  async function saveChoice(
    target: Target,
    enabled: boolean,
    keepCopies = false
  ) {
    const updated = await bridge.setTargetEnabled(
      target.id,
      enabled,
      enabled || keepCopies ? undefined : { onlyIfEmpty: true }
    );

    // The next Library read can fail even though this choice was saved.
    if (updated.enabled === enabled) {
      targetSettingsSaved();
    }

    return updated;
  }

  function saveTargetEnabled(
    target: Target,
    enabled: boolean,
    keepCopies = false
  ) {
    void runChange(
      async () => {
        const updated = await saveChoice(target, enabled, keepCopies);

        if (!enabled && updated.enabled) {
          return askBeforeStopping(updated);
        }

        announceChange(
          `Loadout ${updated.enabled ? "started" : "stopped"} managing Skills for ${updated.name}.`
        );

        return { settled: [{ target, undoable: [] }] };
      },
      (message) =>
        `Loadout couldn't save your choice for ${target.name}: ${message}`
    );
  }

  function setTargetEnabled(target: Target, enabled: boolean) {
    const skillNames = namesOn(library.skills.value, target);

    if (!enabled && skillNames.length) {
      questions.ask({ kind: "stop-managing", target, skillNames });
    } else {
      saveTargetEnabled(target, enabled);
    }
  }

  // Only while none of them can have Skills, so there's nothing to ask about.
  function setTargetsEnabled(targets: Target[], enabled: boolean) {
    void runChange(
      async () => {
        for (const target of targets) {
          await saveChoice(target, enabled);
        }

        announceChange(
          `Loadout ${enabled ? "started" : "stopped"} managing Skills for ${countLabel(targets.length, "AI tool")}.`
        );

        return { settled: targets.map((target) => ({ target, undoable: [] })) };
      },
      (message) =>
        `Loadout couldn't save your choice for every AI tool: ${message}`
    );
  }

  // Refused if others are on there by now.
  function removeCopiesAndStop(target: Target, skillNames: string[]) {
    void runChange(
      async () => {
        const cleanup = await bridge.removeManagedSkillsFromTarget({
          targetId: target.id,
          disableTarget: true,
          expectedSkills: skillNames,
        });
        notify({
          id: `cleanup:${target.id}`,
          kind: cleanup.keptModifiedCopies.length ? "info" : "success",
          message: describeCleanup(cleanup),
        });

        return { settled: [{ target, undoable: [] }] };
      },
      (message) =>
        `Loadout couldn't stop managing Skills for ${target.name}: ${message}`
    );
  }

  return {
    setTargetEnabled,
    setTargetsEnabled,
    keepCopiesAndStop: (target: Target) =>
      saveTargetEnabled(target, false, true),
    removeCopiesAndStop,
  };
}

export type TargetChanges = ReturnType<typeof useTargetChanges>;
