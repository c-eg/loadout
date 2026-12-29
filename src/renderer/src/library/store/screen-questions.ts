import { shallowRef } from "vue";
import type {
  Destination,
  LibraryOverview,
} from "../../../../shared/loadout-bridge";
import { reviseChoice, type PendingChoice } from "../pending-choice";
import type { LibraryState } from "./library-state";

// Asked on the screen where the change started, once the user is there. What
// went wrong stays there too, until they do something else on that screen.
export function createScreenQuestions({
  state,
  activity,
  busy,
  currentDestination,
}: LibraryState) {
  const questions = shallowRef<Partial<Record<Destination, PendingChoice>>>({});
  const problems = shallowRef<Partial<Record<Destination, string>>>({});
  // Why the last scheduled check failed, until another one finishes.
  const scheduledProblem = shallowRef("");

  function setQuestion(screen: Destination, choice?: PendingChoice) {
    questions.value = { ...questions.value, [screen]: choice };
  }

  function setProblem(screen: Destination, message?: string) {
    problems.value = { ...problems.value, [screen]: message };
  }

  // A question waiting on another screen doesn't hold up this one.
  function idle() {
    return (
      state.value.view === "loaded" &&
      !busy.value &&
      !questions.value[currentDestination.value]
    );
  }

  return {
    scheduledProblem,
    hasQuestion: (screen: Destination) => !!questions.value[screen],
    questionHere: () => questions.value[currentDestination.value],
    setQuestion,
    setProblem,
    idle,

    ask(choice: PendingChoice) {
      if (!idle()) return;
      setProblem(currentDestination.value);
      setQuestion(currentDestination.value, choice);
    },
    settle() {
      setQuestion(currentDestination.value);
    },
    // Each question may no longer apply once something else has changed.
    revise(overview: LibraryOverview) {
      questions.value = Object.fromEntries(
        Object.entries(questions.value).map(([screen, choice]) => [
          screen,
          choice && reviseChoice(choice, overview),
        ])
      );
    },

    // Nothing can be answered until the change under way is done.
    choiceOn(screen: Destination) {
      return busy.value ? undefined : questions.value[screen];
    },
    phaseOn(screen: Destination) {
      const { value } = activity;
      if (value.kind === "working" && value.screen === screen) return "working";
      return questions.value[screen] ? "choosing" : "idle";
    },
    problemOn(screen: Destination) {
      if (state.value.view === "failed") return state.value.message;
      const problem = problems.value[screen];
      if (problem) return problem;
      return screen === "updates" ? scheduledProblem.value : "";
    },
  };
}

export type ScreenQuestions = ReturnType<typeof createScreenQuestions>;
