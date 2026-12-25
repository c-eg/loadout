import { messageOf } from "../../../../shared/error-message";
import type { PendingChoice } from "../pending-choice";
import type { ChangeProblem, LibraryLoading } from "./library-loading";
import type { LibraryState } from "./library-state";
import type { ScreenQuestions } from "./screen-questions";

// What a change leaves behind: nothing, or a question that needs an answer.
type Outcome = PendingChoice | void;

// Makes one change at a time, then reads the Library again. Its question or
// problem stays on the screen where the change began.
export function createChangeRunner(
  { state, busy, currentPlace }: LibraryState,
  { setQuestion, setProblem }: ScreenQuestions,
  { load }: LibraryLoading
) {
  return async function runChange(
    change: () => Promise<Outcome>,
    describeFailure: (message: string) => string,
    progress?: string
  ) {
    if (state.value.view !== "loaded" || busy.value) return;
    const screen = currentPlace.value;
    setQuestion(screen);
    setProblem(screen);
    state.value = {
      ...state.value,
      activity: { kind: "working", screen, progress },
    };
    let problem: ChangeProblem | undefined;
    try {
      const choice = await change();
      if (choice) {
        if (state.value.view === "loaded")
          state.value = { ...state.value, activity: { kind: "idle" } };
        setQuestion(screen, choice);
        return;
      }
    } catch (error) {
      problem = { screen, message: describeFailure(messageOf(error)) };
    }
    await load(problem);
  };
}

export type RunChange = ReturnType<typeof createChangeRunner>;
