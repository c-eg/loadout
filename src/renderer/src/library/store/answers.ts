import type { PendingChoice } from "../pending-choice";
import { isModified } from "../skill-targets";
import type { BulkChanges } from "./bulk-changes";
import type { ScreenQuestions } from "./screen-questions";
import type { SkillChanges } from "./skill-changes";
import type { TargetChanges } from "./target-changes";
import type { UpdateChanges } from "./update-changes";

// What should happen to the files a question is about. Every question can end in
// deleting them, and some can go ahead without that.
type Answer = "delete" | "keep";

type Answers = {
  [Kind in PendingChoice["kind"]]: (
    question: Extract<PendingChoice, { kind: Kind }>,
    answer: Answer
  ) => void;
};

// Deleting a modified copy puts a version from the Library in its place.
function forCopies(answer: Answer) {
  return answer === "keep" ? "keep" : "replace";
}

// Goes ahead with what a question held up. The question says which version of
// the files the user saw, so an answer never covers anything newer.
export function createAnswers(
  { questionHere }: ScreenQuestions,
  changes: SkillChanges & UpdateChanges & BulkChanges & TargetChanges
) {
  const answers: Answers = {
    "replace-own-version": ({ skill, target, version }) =>
      changes.setSkillActive(skill, target, true, version),
    "turn-off-modified": ({ skill, target, version }) =>
      changes.setSkillActive(skill, target, false, version),
    "resolve-modified": ({ skill, copies }, answer) =>
      changes.resolveModifiedCopies(
        skill,
        copies.map((copy) => ({ copy, answer: forCopies(answer) }))
      ),
    "update-modified": ({ skill }, answer) =>
      changes.installUpdates([skill], forCopies(answer)),
    // Keeping modified copies here leaves out the Skills that have them.
    "update-all": ({ skills }, answer) =>
      answer === "keep"
        ? changes.installUpdates(skills.filter((skill) => !isModified(skill)))
        : changes.installUpdates(skills, "replace"),
    "remove-from-library": ({ skill }) => changes.removeFromLibrary(skill),
    "delete-unmanaged-skill": ({ skill, version }) =>
      changes.deleteUnmanagedSkill(skill, version),
    "turn-off-skills": ({ target, skillNames }) =>
      changes.turnOffSkills(target, skillNames),
    "stop-managing": ({ target, skillNames }, answer) =>
      answer === "keep"
        ? changes.keepCopiesAndStop(target)
        : changes.removeCopiesAndStop(target, skillNames),
  };

  return function answer(chosen: Answer) {
    const question = questionHere();
    if (!question) return;
    const goAhead = answers[question.kind] as (
      asked: PendingChoice,
      answer: Answer
    ) => void;
    goAhead(question, chosen);
  };
}
