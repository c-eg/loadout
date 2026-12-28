import { inject, provide, type InjectionKey, type Ref } from "vue";
import type { ScreenId, Target } from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useModalOpen } from "../dialogs/modal-state";
import { useToasts } from "../toasts";
import { useUpdateChecks } from "../updates/update-checks";
import { useSkillInstalls } from "./skill-installs";
import { createAnswers } from "./store/answers";
import { useBulkChanges } from "./store/bulk-changes";
import { describeAdded } from "./store/change-messages";
import { createChangeRunner } from "./store/change-runner";
import { useFollowUps } from "./store/follow-ups";
import type { LibraryParts } from "./store/library-parts";
import { createLibraryState } from "./store/library-state";
import { useLibraryView } from "./store/library-view";
import { useOpenElsewhere } from "./store/open-elsewhere";
import { useOverviewNotes } from "./store/overview-notes";
import { createScreenQuestions } from "./store/screen-questions";
import { useSkillChanges } from "./store/skill-changes";
import { useTargetChanges } from "./store/target-changes";
import { useUpdateChanges } from "./store/update-changes";

interface Shell {
  screen: Readonly<Ref<ScreenId>>;
  openUpdates(): void;
  setUpGitHub(): void;
}

// Puts the store together. What each action does is in the file under store/ that
// is named after it.
function createLibrary({ screen, openUpdates, setUpGitHub }: Shell) {
  const { notify } = useToasts();
  const modalOpen = useModalOpen();
  const mention = useOverviewNotes();

  const view = useLibraryView({
    mayRefresh: () => questions.idle() && !checks.refreshingCheck.value,
    onShown(overview) {
      mention(overview);
      questions.revise(overview);
      followUps.dropSettled(overview);
    },
  });
  const library = createLibraryState(view.state, screen);
  const { activity, listShown } = library;
  const questions = createScreenQuestions(library);
  const followUps = useFollowUps(library);
  const checks = useUpdateChecks({
    skills: () => library.overview.value?.skills,
    idle: questions.idle,
    readOverview: view.readForCheck,
    scheduledError(message = "") {
      questions.scheduledProblem.value = message;
    },
    setUpGitHub,
    openUpdates,
  });

  const parts: LibraryParts = {
    library,
    questions,
    followUps,
    reread: view.reread,
    checks,
    runChange: createChangeRunner(library, questions, followUps, view),
    announceChange: useAnnouncement(),
    completed(message) {
      notify({ id: `library:${message}`, kind: "success", message });
    },
  };
  useAnnouncement(() =>
    activity.value.kind === "working" ? activity.value.progress : undefined
  );
  const changes = {
    ...useSkillChanges(parts),
    ...useUpdateChanges(parts),
    ...useBulkChanges(parts),
    ...useTargetChanges(parts),
  };

  // Puts a question away without going ahead. Keeping the AI tool's own version
  // answers the same question in its list too.
  function settle() {
    const question = questions.questionHere();
    questions.settle();
    if (question?.kind === "replace-own-version")
      followUps.settle([
        { target: question.target, skillNames: [question.skill.name] },
      ]);
  }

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
    currentPlace: library.currentPlace,
    retry: view.retry,

    choiceOn: questions.choiceOn,
    phaseOn: questions.phaseOn,
    problemOn: questions.problemOn,
    ask: questions.ask,
    settle,
    answer: createAnswers(questions, changes),

    hasOwnVersion: followUps.hasOwnVersion,
    ownVersionsIn: followUps.ownVersionsIn,
    keepOwnVersions: (target: Target) => followUps.leaveAlone(target, []),
    isPickedByHand: followUps.isPickedByHand,
    pickByHand: followUps.pickByHand,

    checks,
    installs: useSkillInstalls(
      async (added) => {
        await view.addSkills(added);
        parts.completed(describeAdded(added));
        void checks.refreshWait();
      },
      () => screen.value === "library" && listShown.value && !modalOpen.value
    ),

    setSkillActive: changes.setSkillActive,
    setSkillActiveEverywhere: changes.setSkillActiveEverywhere,
    resolveEdits: changes.resolveEdits,
    deleteUnmanagedSkill: changes.deleteUnmanagedSkill,
    updateSkills: changes.updateSkills,
    updateProgressOf: changes.updateProgressOf,
    turnOnSkills: changes.turnOnSkills,
    setTargetEnabled: changes.setTargetEnabled,
    setTargetsEnabled: changes.setTargetsEnabled,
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
