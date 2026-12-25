import type { SkillUpdateRequest } from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";
import { askAboutUpdating } from "../pending-choice";
import { editedIn, isEdited } from "../skill-places";
import { hasAvailableUpdate, type UpdatableSkill } from "../skill-status";
import { describeUpdated } from "./change-messages";
import type { LibraryParts } from "./library-parts";

type EditsAnswer = NonNullable<SkillUpdateRequest["edits"]>["answer"];

function updateRequest(
  skill: UpdatableSkill,
  answer?: EditsAnswer
): SkillUpdateRequest {
  const request = { skillName: skill.name, commitSha: skill.update.commitSha };
  if (!answer || !isEdited(skill)) return request;
  const copies = editedIn(skill).map(({ id, version }) => ({
    targetId: id,
    version,
  }));
  return { ...request, edits: { answer, copies } };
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

  // The edits can be newer than what is on screen.
  async function askAboutEdits(skillNames: string[]) {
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

  // Updates all of them, or none while some have edits the user hasn't decided
  // about.
  function installUpdates(some: UpdatableSkill[], answer?: EditsAnswer) {
    const skillNames = some.map(({ name }) => name);
    void runChange(
      async () => {
        try {
          const outcome = await bridge.updateSkills(
            some.map((skill) => updateRequest(skill, answer))
          );
          if (outcome.kind === "undecided")
            return await askAboutEdits(skillNames);
          completed(describeUpdated(skillNames, outcome.keptModifiedCopies));
          return {
            settled: some.flatMap((skill) =>
              editedIn(skill).map((target) => ({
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
  }

  function updateSkills(some: UpdatableSkill[]) {
    if (library.busy.value || checks.checking.value || !some.length) return;
    const question = askAboutUpdating(some);
    if (question) questions.ask(question);
    else installUpdates(some);
  }

  return { installUpdates, updateSkills };
}

export type UpdateChanges = ReturnType<typeof useUpdateChanges>;
