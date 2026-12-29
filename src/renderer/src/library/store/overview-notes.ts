import type {
  LeftoverFiles,
  LibraryOverview,
} from "../../../../shared/loadout-bridge";
import { useToasts, type Toast } from "../../toasts";

type Note = Pick<Toast, "id" | "kind" | "message">;

function describeLeftover({ skillName, target, folder }: LeftoverFiles): Note {
  return {
    id: `leftover:${folder}`,
    kind: "warning",
    message: `Something was still using the old ${skillName} in ${target.name}, so Loadout couldn't delete all of it. The rest is in ${folder}.`,
  };
}

const outdatedNote: Note = {
  id: "outdated",
  kind: "warning",
  message: "Some Skills couldn't be updated.",
};

const targetSettingsNote: Note = {
  id: "target-settings",
  kind: "warning",
  message: "Your saved AI tool choices are damaged, so every AI tool is off.",
};

function notesAbout({
  leftovers = [],
  outdated,
  targetSettingsDamaged,
  warnings = [],
}: LibraryOverview): Note[] {
  return [
    ...leftovers.map(describeLeftover),
    ...(outdated ? [outdatedNote] : []),
    ...(targetSettingsDamaged ? [targetSettingsNote] : []),
    // Two can say the same. They are never taken off the list.
    ...warnings.map((message, index) => ({
      id: `files:${index}`,
      kind: "error" as const,
      message,
    })),
  ];
}

/** Avoids repeating notifications when a refresh reports the same problem. */
export function useOverviewNotes() {
  const { notify, dismiss } = useToasts();
  const said = new Set<string>();

  function clear(id: string) {
    if (said.delete(id)) {
      dismiss(id);
    }
  }

  function mention(overview: LibraryOverview) {
    const notes = notesAbout(overview);

    for (const old of said) {
      if (!notes.some(({ id }) => id === old)) {
        clear(old);
      }
    }

    for (const note of notes) {
      if (said.has(note.id)) {
        continue;
      }

      said.add(note.id);
      notify(note);
    }
  }

  return { mention, targetSettingsSaved: () => clear(targetSettingsNote.id) };
}
