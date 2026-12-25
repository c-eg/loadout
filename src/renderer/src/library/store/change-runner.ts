import { messageOf } from "../../../../shared/error-message";
import type { PendingChoice } from "../pending-choice";
import type { Settled, ToolFollowUps } from "./follow-ups";
import type { ChangeProblem, LibraryLoading } from "./library-loading";
import type { LibraryState } from "./library-state";
import type { ScreenQuestions } from "./screen-questions";

// What a change leaves behind: a question that needs an answer or, once it is
// made, what the user has settled by it.
type Outcome = { question: PendingChoice } | { settled: Settled[] };

// Makes one change at a time, then reads the Library again. Its question or
// problem stays on the screen where the change began.
export function createChangeRunner(
  { state, busy, currentPlace }: LibraryState,
  { setQuestion, setProblem }: ScreenQuestions,
  followUps: ToolFollowUps,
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
      const outcome = await change();
      if ("question" in outcome) {
        if (state.value.view === "loaded")
          state.value = { ...state.value, activity: { kind: "idle" } };
        setQuestion(screen, outcome.question);
        return;
      }
      followUps.settle(outcome.settled);
    } catch (error) {
      problem = { screen, message: describeFailure(messageOf(error)) };
    }
    await load(problem);
  };
}

export type RunChange = ReturnType<typeof createChangeRunner>;
