import type { LibraryOverview } from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";
import type { Activity, LibraryState } from "./library-state";
import { useOverviewNotes } from "./overview-notes";
import type { OwnVersions } from "./own-versions";
import type { ScreenQuestions } from "./screen-questions";

// Reads the Library and shows it. Something newer can arrive during a read, so
// anything that uses `read` has to check before it shows the result.
export function useOverviewReader(
  { state, activity }: LibraryState,
  questions: ScreenQuestions,
  ownVersions: OwnVersions
) {
  const bridge = useLoadoutBridge();
  const mention = useOverviewNotes();
  const read = () => bridge.getLibraryOverview();

  function show(overview: LibraryOverview, shown: Activity = { kind: "idle" }) {
    mention(overview);
    state.value = { view: "loaded", overview, activity: shown };
    questions.revise(overview);
    ownVersions.dropSettled(overview);
  }

  // Reads again if something newer has arrived by then, such as Skills that were
  // added meanwhile.
  async function readLatest(): Promise<LibraryOverview> {
    const shown = state.value;
    const next = await read().catch((error: unknown) => {
      if (state.value === shown) throw error;
    });
    return next && state.value === shown ? next : readLatest();
  }

  return {
    read,
    readLatest,
    show,
    // For a question about how things are now, while a change is under way.
    async reread() {
      const next = await readLatest();
      show(next, activity.value);
      return next;
    },
    // Lets an update check decide when to show what it read. Whatever else has
    // arrived since the read began is newer.
    async readForCheck() {
      const shown = state.value;
      const next = await read();
      return {
        ...next,
        apply() {
          if (state.value !== shown) return false;
          if (shown.view === "loaded") show(next);
          return true;
        },
      };
    },
  };
}

export type OverviewReader = ReturnType<typeof useOverviewReader>;
