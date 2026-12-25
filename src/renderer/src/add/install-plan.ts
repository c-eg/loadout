import { computed } from "vue";
import type {
  InstallSkillRequest,
  SkillPreview,
  TargetReference,
} from "../../../shared/loadout-bridge";
import { useLibrary } from "../library/library-store";
import type { ExistingFolders } from "./existing-folders";
import { labelAdd, summarise, type Plan } from "./plan-summary";
import type { SkillChoices } from "./skill-choices";
import type { ToolChoices } from "./tool-choices";

// What Add would do with everything the user has chosen.
export function useInstallPlan(
  { chosen, picked, needsFolder }: SkillChoices,
  { ticked }: ToolChoices,
  folders: ExistingFolders
) {
  const { enabledTargets } = useLibrary();

  // A folder that stays keeps its Skill out of that AI tool.
  const keptOut = computed(
    () =>
      new Map(
        ticked.value.map((target) => [
          target,
          folders.relevant.value
            .filter(
              (folder) =>
                folder.target.id === target.id &&
                folders.answerOf(folder) !== "replace"
            )
            .map(({ skillName }) => skillName),
        ])
      )
  );
  const receiving = computed(() =>
    ticked.value.filter(
      (target) =>
        !picked.value.length ||
        keptOut.value.get(target)!.length < picked.value.length
    )
  );
  const plan = computed((): Plan => ({
    picked: picked.value.map(({ name }) => name),
    needsFolder: needsFolder.value,
    undecided: folders.undecided.value,
    replacing: folders.replacing.value,
    enabled: enabledTargets.value,
    ticked: ticked.value,
    receiving: receiving.value,
    keptOut: keptOut.value,
  }));
  const blocked = computed(
    () =>
      !picked.value.length ||
      needsFolder.value.length > 0 ||
      folders.undecided.value.length > 0 ||
      folders.look.value.kind === "failed"
  );

  function requestFor(
    { name, source }: SkillPreview,
    targets: TargetReference[]
  ): InstallSkillRequest {
    const here = folders.relevant.value.filter(
      ({ skillName }) => skillName === name
    );
    const replacing = here.flatMap((folder) =>
      folder.kind === "unmanaged-skill" &&
      folders.answerOf(folder) === "replace"
        ? [[folder.target.id, folder.version] as const]
        : []
    );
    const kept = here
      .map(({ target }) => target.id)
      .filter((id) => !replacing.some(([replaced]) => replaced === id));
    return {
      source,
      targetIds: targets.map(({ id }) => id).filter((id) => !kept.includes(id)),
      replacing: Object.fromEntries(replacing),
    };
  }

  return {
    // The ticked AI tools that get at least one of the Skills.
    receiving,
    blocked,
    summary: computed(() => summarise(plan.value)),
    label: computed(() => labelAdd(plan.value)),
    // Exactly what the summary describes. Nothing while something is undecided.
    batch: computed(() => {
      if (blocked.value) return undefined;
      const skills = picked.value.map(({ name, folders: options }) =>
        options.find(({ source }) => source.path === chosen.value.get(name))!
      );
      const targets = ticked.value.map(({ id, name }) => ({ id, name }));
      return {
        skills,
        targets,
        requests: skills.map((skill) => requestFor(skill, targets)),
      };
    }),
  };
}
