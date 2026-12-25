import { inject, provide, type InjectionKey, type Ref } from "vue";
import type { ScreenId, Target } from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useModalOpen } from "../dialogs/modal-state";
import { useToasts } from "../toasts";
import { useUpdateChecks } from "../updates/update-checks";
import { useBulkChanges } from "./store/bulk-changes";
import { createChangeRunner } from "./store/change-runner";
import { useLibraryInstalls } from "./store/library-installs";
import { useLibraryLoading } from "./store/library-loading";
import type { LibraryParts } from "./store/library-parts";
import { createLibraryState } from "./store/library-state";
import { useOpenElsewhere } from "./store/open-elsewhere";
import { useOverviewReader } from "./store/overview-reader";
import { createOwnVersions } from "./store/own-versions";
import { createScreenQuestions } from "./store/screen-questions";
import { useSkillChanges } from "./store/skill-changes";
import { useTargetChanges } from "./store/target-changes";
import { useTurnOnUndo } from "./store/turn-on-undo";
import { useUpdateChanges } from "./store/update-changes";

interface Shell {
  screen: Readonly<Ref<ScreenId>>;
  openUpdates(): void;
  signIn(): void;
}

// Puts the store together. What each action does is in the file under store/ that
// is named after it.
function createLibrary({ screen, openUpdates, signIn }: Shell) {
  const { notify } = useToasts();
  const modalOpen = useModalOpen();

  const library = createLibraryState(screen);
  const { activity, currentPlace, listShown } = library;
  const questions = createScreenQuestions(library);
  const ownVersions = createOwnVersions(library);
  const reader = useOverviewReader(library, questions, ownVersions);
  const checks = useUpdateChecks({
    skills: () => library.overview.value?.skills,
    idle: questions.idle,
    readOverview: reader.readForCheck,
    scheduledError(message = "") {
      questions.scheduledProblem.value = message;
    },
    signIn,
    openUpdates,
  });
  const loading = useLibraryLoading(library, questions, reader, checks);

  const parts: LibraryParts = {
    library,
    questions,
    ownVersions,
    undo: useTurnOnUndo(),
    reader,
    checks,
    runChange: createChangeRunner(library, questions, loading),
    announceChange: useAnnouncement(),
    completed(message) {
      notify({ id: `library:${message}`, kind: "success", message });
    },
  };
  useAnnouncement(() =>
    activity.value.kind === "working" ? activity.value.progress : undefined
  );

  return {
    state: library.state,
    skills: library.skills,
    upToDate: library.upToDate,
    newVersionCount: library.newVersionCount,
    targets: library.targets,
    enabledTargets: library.enabledTargets,
    unmanagedSkills: library.unmanagedSkills,
    busy: library.busy,
    listShown,
    updatesShown: library.updatesShown,
    currentPlace,
    retry: loading.retry,

    choiceOn: questions.choiceOn,
    phaseOn: questions.phaseOn,
    problemOn: questions.problemOn,
    ask: questions.ask,
    settle: questions.settle,

    hasOwnVersion: ownVersions.hasOwnVersion,
    ownVersionsIn: ownVersions.ownVersionsIn,
    keepOwnVersions: (target: Target) => ownVersions.leaveAlone(target, []),

    checks,
    installs: useLibraryInstalls(
      parts,
      loading,
      () => screen.value === "library" && listShown.value && !modalOpen.value
    ),
    ...useSkillChanges(parts),
    ...useUpdateChanges(parts),
    ...useBulkChanges(parts),
    ...useTargetChanges(parts),
    ...useOpenElsewhere(),
  };
}

export type LibraryStore = ReturnType<typeof createLibrary>;
const libraryKey: InjectionKey<LibraryStore> = Symbol("library");

// Library, Updates and Settings all show the same Skills and AI tools, so one
// read and one change at a time serve every screen.
export function provideLibrary(shell: Shell): LibraryStore {
  const library = createLibrary(shell);
  provide(libraryKey, library);
  return library;
}

export function useLibrary(): LibraryStore {
  const library = inject(libraryKey);
  if (!library) throw new Error("The Library has not been provided.");
  return library;
}
