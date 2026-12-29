import { shallowRef } from "vue";
import type {
  LibrarySkill,
  SkillUpdateRequest,
  UpdateProgress,
} from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";
import { askAboutUpdating } from "../pending-choice";
import { isModified, modifiedIn } from "../skill-targets";
import { hasAvailableUpdate, type UpdatableSkill } from "../skill-status";
import { describeUpdated } from "./change-messages";
import type { LibraryParts } from "./library-parts";
import { skillProgress } from "./update-progress";

type ModifiedCopiesAnswer = NonNullable<
  SkillUpdateRequest["modifiedCopies"]
>["answer"];

function updateRequest(
  skill: UpdatableSkill,
  answer?: ModifiedCopiesAnswer
): SkillUpdateRequest {
  const request = { skillName: skill.name, commitSha: skill.update.commitSha };

  if (!answer || !isModified(skill)) {
    return request;
  }

  const copies = modifiedIn(skill).map(({ id, version }) => ({
    targetId: id,
    version,
  }));

  return { ...request, modifiedCopies: { answer, copies } };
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

    if (!question) {
      throw new Error("The files changed at the same time. Try again.");
    }

    return { question };
  }

  // One undecided Modified copy holds up the entire batch.
  async function installUpdates(
    skills: UpdatableSkill[],
    answer?: ModifiedCopiesAnswer
  ) {
    if (library.busy.value) {
      return;
    }

    const skillNames = skills.map(({ name }) => name);
    const showProgress = (progress: UpdateProgress) => {
      updating.value = { skillNames, progress };
    };
    showProgress({ kind: "downloading", skillIndex: 0, downloadedFiles: 0 });
    await runChange(
      async () => {
        try {
          const outcome = await bridge.updateSkills(
            skills.map((skill) => updateRequest(skill, answer)),
            showProgress
          );

          if (outcome.kind === "undecided") {
            return await askAboutModifiedCopies(skillNames);
          }

          completed(describeUpdated(skillNames, outcome.keptModifiedCopies));

          return {
            settled: skills.flatMap((skill) =>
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
    if (!updating.value) {
      return undefined;
    }

    const { skillNames, progress } = updating.value;
    const index = skillNames.indexOf(name);

    return index < 0 ? undefined : skillProgress(index, progress);
  }

  function updateSkills(skills: UpdatableSkill[]) {
    if (library.busy.value || checks.checking.value || !skills.length) {
      return;
    }

    const question = askAboutUpdating(skills);

    if (question) {
      questions.ask(question);
    } else {
      void installUpdates(skills);
    }
  }

  return { installUpdates, updateSkills, updateProgressOf };
}

export type UpdateChanges = ReturnType<typeof useUpdateChanges>;
