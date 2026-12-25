import { onMounted, onUnmounted } from "vue";
import { messageOf } from "../../../../shared/error-message";
import type { Destination } from "../../../../shared/loadout-bridge";
import { useBackgroundRefresh } from "../../background-refresh";
import type { UpdateChecks } from "../../updates/update-checks";
import type { LibraryState } from "./library-state";
import type { OverviewReader } from "./overview-reader";
import type { ScreenQuestions } from "./screen-questions";

export interface ChangeProblem {
  screen: Destination;
  message: string;
}

// Opens the Library, and reads it again whenever it may have changed.
export function useLibraryLoading(
  { state }: LibraryState,
  questions: ScreenQuestions,
  reader: OverviewReader,
  checks: UpdateChecks
) {
  const background = useBackgroundRefresh(
    () =>
      !checks.refreshingCheck.value &&
      questions.idle() &&
      state.value.view === "loaded"
        ? state.value
        : undefined,
    reader.read,
    (_, next) => reader.show(next)
  );

  // What went wrong is only explained once the user can do something about it.
  async function load(problem?: ChangeProblem) {
    background.clearPending();
    try {
      reader.show(await reader.readLatest());
    } catch (error) {
      state.value = {
        view: "failed",
        message: `Loadout couldn't open your Library: ${messageOf(error)}`,
      };
    }
    if (problem) questions.setProblem(problem.screen, problem.message);
  }

  // Load again at once, so another request can't start a second retry that
  // lands after the user has moved on.
  function retry() {
    if (state.value.view !== "failed") return false;
    state.value = { view: "loading" };
    void load();
    return true;
  }

  // The window regained focus, so files may have changed outside Loadout.
  function refresh() {
    void checks.refreshWait();
    if (!retry()) background.request();
  }

  onMounted(() => {
    window.addEventListener("focus", refresh);
    void load();
  });
  onUnmounted(() => window.removeEventListener("focus", refresh));

  return { load, retry, refreshLater: background.request };
}

export type LibraryLoading = ReturnType<typeof useLibraryLoading>;
