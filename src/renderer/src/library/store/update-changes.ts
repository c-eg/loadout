import { shallowRef } from "vue";
import type {
  LibrarySkill,
  SkillUpdateRequest,
  UpdateProgress,
} from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";
import { askAboutUpdating } from "../pending-choice";
import { modifiedIn, isModified } from "../skill-targets";
import { hasAvailableUpdate, type UpdatableSkill } from "../skill-status";
import { describeUpdated } from "./change-messages";
import type { LibraryParts } from "./library-parts";
import { skillProgress } from "./update-progress";

type ModifiedCopiesAnswer = NonNullable<
  SkillUpdateRequest["modified"]
>["answer"];

function updateRequest(
  skill: UpdatableSkill,
  answer?: ModifiedCopiesAnswer
): SkillUpdateRequest {
  const request = { skillName: skill.name, commitSha: skill.update.commitSha };
  if (!answer || !isModified(skill)) return request;
  const copies = modifiedIn(skill).map(({ id, version }) => ({
    targetId: id,
    version,
  }));
  return { ...request, modified: { answer, copies } };
}

export function useUpdateChanges({
  library,
  questions,
  reread,
  checks,
  runChange,
  completed,
}: LibraryParts) {
  const bridge = useLoadoutBridge();
  const updating = shallowRef<{
    skillNames: string[];
    progress: UpdateProgress;
  }>();

  // The edits can be newer than what is on screen.
  async function askAboutModifiedCopies(skillNames: string[]) {
    const { skills } = await reread();
    const question = askAboutUpdating(
      skills
        .filter(({ name }) => skillNames.includes(name))
        .filter(hasAvailableUpdate)
    );
    if (!question)
      throw new Error("The files changed at the same time. Try again.");
    return { question };
  }

  // Updates all of them, or none while some have modified copies the user hasn't
  // decided about.
  async function installUpdates(
    some: UpdatableSkill[],
    answer?: ModifiedCopiesAnswer
  ) {
    if (library.busy.value) return;
    const skillNames = some.map(({ name }) => name);
    const showProgress = (progress: UpdateProgress) => {
      updating.value = { skillNames, progress };
    };
    showProgress({ kind: "downloading", skillIndex: 0, downloadedFiles: 0 });
    await runChange(
      async () => {
        try {
          const outcome = await bridge.updateSkills(
            some.map((skill) => updateRequest(skill, answer)),
            showProgress
          );
          if (outcome.kind === "undecided")
            return await askAboutModifiedCopies(skillNames);
          completed(describeUpdated(skillNames, outcome.keptModifiedCopies));
          return {
            settled: some.flatMap((skill) =>
              modifiedIn(skill).map((target) => ({
                target,
                skillNames: [skill.name],
              }))
            ),
          };
        } finally {
          void checks.refreshWait();
        }
      },
      (message) => `Loadout couldn't apply the update: ${message}`,
      "Updating Skills…"
    );
    updating.value = undefined;
  }

  // Undefined unless it is being updated.
  function updateProgressOf({ name }: LibrarySkill) {
    if (!updating.value) return undefined;
    const { skillNames, progress } = updating.value;
    const index = skillNames.indexOf(name);
    return index < 0 ? undefined : skillProgress(index, progress);
  }

  function updateSkills(some: UpdatableSkill[]) {
    if (library.busy.value || checks.checking.value || !some.length) return;
    const question = askAboutUpdating(some);
    if (question) questions.ask(question);
    else void installUpdates(some);
  }

  return { installUpdates, updateSkills, updateProgressOf };
}

export type UpdateChanges = ReturnType<typeof useUpdateChanges>;
