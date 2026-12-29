import { messageOf } from "../../../../shared/error-message";
import { useToasts, type Toast } from "../../toasts";
import type { PendingChoice } from "../pending-choice";
import type { Settled, ToolFollowUps } from "./follow-ups";
import type { LibraryState } from "./library-state";
import type { ShownLibrary } from "./library-view";
import type { ScreenQuestions } from "./screen-questions";

// What a change leaves behind: a question that needs an answer or, once it is
// made, what the user has settled by it. That can take away an earlier report,
// so a report that replaces it is shown afterwards. A change made in only some
// AI tools can leave a question or a problem about the rest.
export type Outcome =
  | { question: PendingChoice; settled?: undefined }
  | {
      settled: Settled[];
      report?: Toast;
      question?: PendingChoice;
      problem?: string;
    };

/**
 * Runs one change at a time. Questions and errors stay on the screen that
 * started the change, even if the user navigates away.
 */
export function createChangeRunner(
  { state, busy, currentDestination }: LibraryState,
  { hasQuestion, setQuestion, setProblem }: ScreenQuestions,
  followUps: ToolFollowUps,
  view: ShownLibrary
) {
  const { notify } = useToasts();

  return async function runChange(
    change: () => Promise<Outcome>,
    describeFailure: (message: string) => string,
    progress?: string
  ) {
    if (state.value.view !== "loaded" || busy.value) {
      return;
    }

    const screen = currentDestination.value;
    // A replacement question needs to explain why the user is seeing it again.
    const again = hasQuestion(screen);
    setQuestion(screen);
    setProblem(screen);
    view.setActivity({ kind: "working", screen, progress });
    let problem: string | undefined;

    try {
      const outcome = await change();

      if (!outcome.settled) {
        view.setActivity({ kind: "idle" });
        setQuestion(screen, { ...outcome.question, again });

        return;
      }

      followUps.settle(outcome.settled);

      if (outcome.report) {
        notify(outcome.report);
      }

      problem = outcome.problem;

      // Reading the Library drops it if it no longer applies.
      if (outcome.question) {
        setQuestion(screen, { ...outcome.question, again });
      }
    } catch (error) {
      problem = describeFailure(messageOf(error));
    }

    await view.load();

    // Nothing can be answered until the Library is back.
    if (state.value.view !== "loaded") {
      setQuestion(screen);
    }

    // What went wrong is only explained once the user can do something about it.
    if (problem) {
      setProblem(screen, problem);
    }
  };
}

export type RunChange = ReturnType<typeof createChangeRunner>;
