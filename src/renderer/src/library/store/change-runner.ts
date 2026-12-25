import { messageOf } from "../../../../shared/error-message";
import type { PendingChoice } from "../pending-choice";
import type { Settled, ToolFollowUps } from "./follow-ups";
import type { LibraryState } from "./library-state";
import type { ShownLibrary } from "./library-view";
import type { ScreenQuestions } from "./screen-questions";

// What a change leaves behind: a question that needs an answer or, once it is
// made, what the user has settled by it.
export type Outcome = { question: PendingChoice } | { settled: Settled[] };

// Makes one change at a time, then reads the Library again. Its question or
// problem stays on the screen where the change began.
export function createChangeRunner(
  { state, busy, currentPlace }: LibraryState,
  { hasQuestion, setQuestion, setProblem }: ScreenQuestions,
  followUps: ToolFollowUps,
  view: ShownLibrary
) {
  return async function runChange(
    change: () => Promise<Outcome>,
    describeFailure: (message: string) => string,
    progress?: string
  ) {
    if (state.value.view !== "loaded" || busy.value) return;
    const screen = currentPlace.value;
    // The user has just answered one, so another is about files that have changed.
    const again = hasQuestion(screen);
    setQuestion(screen);
    setProblem(screen);
    view.setActivity({ kind: "working", screen, progress });
    let problem: string | undefined;
    try {
      const outcome = await change();
      if ("question" in outcome) {
        view.setActivity({ kind: "idle" });
        setQuestion(screen, { ...outcome.question, again });
        return;
      }
      followUps.settle(outcome.settled);
    } catch (error) {
      problem = describeFailure(messageOf(error));
    }
    await view.load();
    // What went wrong is only explained once the user can do something about it.
    if (problem) setProblem(screen, problem);
  };
}

export type RunChange = ReturnType<typeof createChangeRunner>;
