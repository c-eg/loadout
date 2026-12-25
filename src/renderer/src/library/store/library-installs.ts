import type { LibrarySkill } from "../../../../shared/loadout-bridge";
import { useSkillInstalls } from "../skill-installs";
import { describeAdded } from "./change-messages";
import type { LibraryLoading } from "./library-loading";
import type { LibraryParts } from "./library-parts";

// Installs run in the background, so the Skills they add have to fit in with
// whatever else is happening by then.
export function useLibraryInstalls(
  { library, questions, reader, checks, completed }: LibraryParts,
  { refreshLater }: LibraryLoading,
  canSeeLibrary: () => boolean
) {
  const { state } = library;

  async function onSkillsAdded(added: LibrarySkill[]) {
    const shown = state.value;
    try {
      const next = await reader.read();
      if (state.value === shown && questions.idle()) reader.show(next);
      else reconcileLater(added);
    } catch {
      reconcileLater(added);
    }
    completed(describeAdded(added));
    void checks.refreshWait();
  }

  // A different action owns the current view. Fill the incoming rows from the
  // install result until it is safe to read everything again.
  function reconcileLater(added: LibrarySkill[]) {
    if (state.value.view === "loaded") {
      const { overview: current } = state.value;
      const known = new Set(current.skills.map(({ name }) => name));
      const missing = added.filter(({ name }) => !known.has(name));
      if (missing.length)
        state.value = {
          ...state.value,
          overview: {
            ...current,
            skills: [...current.skills, ...missing],
            upToDate: undefined,
          },
        };
    }
    refreshLater();
  }

  return useSkillInstalls(onSkillsAdded, canSeeLibrary);
}
