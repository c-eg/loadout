import {
  computed,
  inject,
  onMounted,
  onUnmounted,
  provide,
  shallowRef,
  type InjectionKey,
  type Ref,
} from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  LibraryOverview,
  LibrarySkill,
  ScreenId,
  SkillChoice,
  SkillUpdateRequest,
  Target,
  TargetCleanup,
  TargetReference,
  TurnedOnSkills,
  UnmanagedSkill,
} from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useBackgroundRefresh } from "../background-refresh";
import { countLabel } from "../count-label";
import { useModalOpen } from "../dialogs/modal-state";
import { useLoadoutBridge } from "../loadout-bridge";
import { useToasts } from "../toasts";
import { useUpdateCheckFeedback } from "../updates/update-check-feedback";
import { useSkillInstalls } from "./skill-installs";
import { namesOf } from "./skill-places";
import { hasAvailableUpdate, hasDrift } from "./skill-status";
import { describeTurnedOnSkills } from "./turned-on-skills";

export type PendingChoice =
  | { kind: "replace-own-version"; skill: LibrarySkill; target: Target }
  | { kind: "turn-off-edited"; skill: LibrarySkill; target: Target }
  | {
      kind: "discard-edits";
      skill: LibrarySkill;
      targets: TargetReference[];
    }
  | { kind: "remove-from-library"; skill: LibrarySkill }
  | { kind: "delete-outside-skill"; skill: UnmanagedSkill }
  | { kind: "turn-off-every-skill"; target: Target }
  | { kind: "stop-managing"; target: Target };

// Shown on the screen where the change started.
interface Problem {
  screen: ScreenId;
  message: string;
}

type Activity =
  | { kind: "idle"; problem?: Problem }
  | { kind: "working"; progress?: string }
  // Asked on the screen where the change started, once the user is there.
  | { kind: "choosing"; screen: ScreenId; choice: PendingChoice };

type LibraryState =
  | { view: "loading" }
  | { view: "failed"; message: string }
  | { view: "loaded"; overview: LibraryOverview; activity: Activity };

// What a change leaves behind: nothing, or a question that needs an answer.
type Outcome = PendingChoice | void;

interface Shell {
  screen: Readonly<Ref<ScreenId>>;
  openUpdates(): void;
  signIn(): void;
}

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

function skillSummary(names: string[]) {
  return names.length === 1 ? names[0]! : countLabel(names.length, "Skill");
}

function describeBulkFailure(target: Target) {
  return (message: string) =>
    `Loadout couldn't turn on Skills in ${target.name}: ${message}`;
}

function describeCleanup({
  target,
  removedSkills,
  keptModifiedCopies: kept,
}: TargetCleanup) {
  const count = countLabel(removedSkills.length, "Skill");
  const sentences = [
    target.enabled
      ? `Turned off ${count} in ${target.name}.`
      : `Loadout stopped managing Skills for ${target.name} and deleted ${count} there.`,
  ];
  if (kept.length)
    sentences.push(
      `${conjunction.format(kept)} ${kept.length === 1 ? "was" : "were"} edited there, so Loadout left ${kept.length === 1 ? "it" : "them"} in place.`
    );
  return sentences.join(" ");
}

function createLibrary(shell: Shell) {
  const bridge = useLoadoutBridge();
  const { notify, dismiss } = useToasts();
  const announceChange = useAnnouncement();
  const modalOpen = useModalOpen();
  const state = shallowRef<LibraryState>({ view: "loading" });
  // Whether the Library's list, with any installs in it, is on screen.
  const listShown = shallowRef(false);
  // Skills left alone because the AI tool already has its own version.
  const ownVersions = shallowRef<{
    targetId: Target["id"];
    skillNames: string[];
  }>();

  const overview = computed(() =>
    state.value.view === "loaded" ? state.value.overview : undefined
  );
  const skills = computed(() => overview.value?.skills ?? []);
  const targets = computed(() => overview.value?.targets ?? []);
  const enabledTargets = computed(() =>
    targets.value.filter((target) => target.enabled)
  );
  const outsideSkills = computed(() => overview.value?.unmanagedSkills ?? []);
  const activity = computed<Activity>(() =>
    state.value.view === "loaded" ? state.value.activity : { kind: "idle" }
  );
  const busy = computed(() => activity.value.kind === "working");
  function choiceOn(screen: ScreenId) {
    const { value } = activity;
    return value.kind === "choosing" && value.screen === screen
      ? value.choice
      : undefined;
  }
  const idle = () =>
    state.value.view === "loaded" && activity.value.kind === "idle";
  useAnnouncement(() =>
    activity.value.kind === "working" ? activity.value.progress : undefined
  );

  function problemOn(screen: ScreenId) {
    if (state.value.view === "failed") return state.value.message;
    const { value } = activity;
    return value.kind === "idle" && value.problem?.screen === screen
      ? value.problem.message
      : "";
  }

  function completed(message: string) {
    notify({ id: `library:${message}`, kind: "success", message });
  }

  function settle(problem?: Problem) {
    if (state.value.view === "loaded")
      state.value = { ...state.value, activity: { kind: "idle", problem } };
  }

  const readOverview = () => bridge.getLibraryOverview();

  const checks = useUpdateCheckFeedback({
    skills: () => overview.value?.skills,
    idle,
    readOverview,
    applyOverview(next) {
      if (state.value.view === "loaded")
        state.value = { ...state.value, overview: next };
    },
    scheduledError(message) {
      const { value } = activity;
      if (message) settle({ screen: "updates", message });
      else if (value.kind === "idle" && value.problem?.screen === "updates")
        settle();
    },
    signIn: shell.signIn,
    openUpdates: shell.openUpdates,
  });

  const background = useBackgroundRefresh(
    () =>
      !checks.refreshingCheck.value && idle() && state.value.view === "loaded"
        ? state.value
        : undefined,
    readOverview,
    (shown, next) => {
      state.value = { ...shown, overview: next };
    }
  );

  async function load(problem?: Problem) {
    background.clearPending();
    try {
      state.value = {
        view: "loaded",
        overview: await readOverview(),
        activity: { kind: "idle", problem },
      };
    } catch (error) {
      state.value = {
        view: "failed",
        message: `Loadout couldn't open your Library: ${messageOf(error)}`,
      };
    }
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

  const installs = useSkillInstalls(
    onSkillsAdded,
    () =>
      shell.screen.value === "library" && listShown.value && !modalOpen.value
  );

  async function onSkillsAdded(added: LibrarySkill[]) {
    const shown = state.value;
    try {
      const next = await readOverview();
      if (state.value === shown && idle() && shown.view === "loaded")
        state.value = { ...shown, overview: next };
      else reconcileLater(added);
    } catch {
      reconcileLater(added);
    }
    completed(
      `Added ${skillSummary(added.map(({ name }) => name))} to your Library.`
    );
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
          overview: { ...current, skills: [...current.skills, ...missing] },
        };
    }
    background.request();
  }

  function ask(choice: PendingChoice) {
    if (state.value.view === "loaded" && idle())
      state.value = {
        ...state.value,
        activity: { kind: "choosing", screen: shell.screen.value, choice },
      };
  }

  async function runChange(
    change: () => Promise<Outcome>,
    describeFailure: (message: string) => string,
    progress?: string
  ) {
    if (state.value.view !== "loaded" || busy.value) return;
    const screen = shell.screen.value;
    state.value = { ...state.value, activity: { kind: "working", progress } };
    let problem: Problem | undefined;
    try {
      const choice = await change();
      if (choice) {
        if (state.value.view === "loaded")
          state.value = {
            ...state.value,
            activity: { kind: "choosing", screen, choice },
          };
        return;
      }
    } catch (error) {
      problem = { screen, message: describeFailure(messageOf(error)) };
    }
    await load(problem);
  }

  // The change says when it needs a choice, so nothing can alter the files
  // between a check and the change itself.
  function setSkillActive(
    skill: LibrarySkill,
    target: Target,
    change:
      | { active: true; overwriteUnmanagedSkill?: boolean }
      | { active: false; deleteModifiedCopy?: boolean }
  ) {
    void runChange(
      async () => {
        const outcome = await bridge.setSkillActiveInTarget({
          skillName: skill.name,
          targetId: target.id,
          ...change,
        });
        if (outcome.kind === "modified-copy")
          return { kind: "turn-off-edited", skill, target };
        if (outcome.kind === "unmanaged-skill")
          return { kind: "replace-own-version", skill, target };
        announceChange(
          `${skill.name} ${change.active ? "on" : "off"} in ${target.name}.`
        );
      },
      (message) =>
        `Loadout couldn't change ${skill.name} in ${target.name}: ${message}`
    );
  }

  // Leaves alone any copy or folder that would need its own answer.
  function setSkillActiveEverywhere(
    skill: LibrarySkill,
    places: Target[],
    active: boolean
  ) {
    void runChange(
      async () => {
        const skipped: Target[] = [];
        for (const target of places) {
          const outcome = await bridge.setSkillActiveInTarget({
            skillName: skill.name,
            targetId: target.id,
            active,
          });
          if (outcome.kind !== "changed") skipped.push(target);
        }
        if (skipped.length < places.length)
          announceChange(
            `${skill.name} ${active ? "on" : "off"} in ${countLabel(places.length - skipped.length, "AI tool")}.`
          );
        if (!skipped.length) return;
        const have = skipped.length === 1 ? "has" : "have";
        notify({
          id: `skipped:${skill.name}`,
          kind: "info",
          message: active
            ? `${namesOf(skipped)} already ${have} ${skipped.length === 1 ? "its" : "their"} own ${skill.name}, so Loadout left it alone.`
            : `${skill.name} is still on in ${namesOf(skipped)} because it was edited there.`,
        });
      },
      (message) => `Loadout couldn't change ${skill.name}: ${message}`
    );
  }

  function restoreCopies(
    skill: LibrarySkill,
    places: TargetReference[],
    discardEdits: boolean
  ) {
    void runChange(
      async () => {
        for (const { id } of places)
          await bridge.restoreTargetCopy({
            skillName: skill.name,
            targetId: id,
            overwriteModifiedCopy: discardEdits,
          });
        completed(
          discardEdits
            ? `Replaced ${skill.name} in ${namesOf(places)} with the version in your Library.`
            : `Put ${skill.name} back in ${namesOf(places)}.`
        );
      },
      (message) =>
        `Loadout couldn't restore ${skill.name} in ${namesOf(places)}: ${message}`
    );
  }

  function keepEdits(skill: LibrarySkill, places: TargetReference[]) {
    void runChange(
      async () => {
        for (const { id } of places)
          await bridge.stopManagingTargetCopy({
            skillName: skill.name,
            targetId: id,
          });
        completed(
          `Kept the edits to ${skill.name} in ${namesOf(places)}. Loadout no longer updates ${places.length === 1 ? "that copy" : "those copies"}.`
        );
      },
      (message) =>
        `Loadout couldn't keep the edits to ${skill.name}: ${message}`
    );
  }

  // The copies were deleted outside Loadout and the user agrees.
  function leaveOff(skill: LibrarySkill, places: TargetReference[]) {
    void runChange(
      async () => {
        for (const { id } of places)
          await bridge.setSkillActiveInTarget({
            skillName: skill.name,
            targetId: id,
            active: false,
          });
        completed(`Turned off ${skill.name} in ${namesOf(places)}.`);
      },
      (message) => `Loadout couldn't turn off ${skill.name}: ${message}`
    );
  }

  function removeFromLibrary(skill: LibrarySkill) {
    void runChange(
      async () => {
        const { keptModifiedCopies: kept } =
          await bridge.removeSkillFromLibrary(skill.name);
        completed(
          `Removed ${skill.name} from your Library.` +
            (kept.length
              ? ` The edited ${kept.length === 1 ? "copy" : "copies"} in ${namesOf(kept)} ${kept.length === 1 ? "stays" : "stay"} where ${kept.length === 1 ? "it is" : "they are"}.`
              : "")
        );
      },
      (message) =>
        `Loadout couldn't remove ${skill.name} from your Library: ${message}`
    );
  }

  function deleteOutsideSkill(skill: UnmanagedSkill) {
    void runChange(
      async () => {
        await bridge.removeUnmanagedSkill({
          targetId: skill.target.id,
          name: skill.name,
        });
        completed(`Deleted ${skill.name} from ${skill.target.name}.`);
      },
      (message) =>
        `Loadout couldn't delete ${skill.name} from ${skill.target.name}: ${message}`
    );
  }

  function updateSkills(requests: SkillUpdateRequest[]) {
    if (busy.value || checks.checking.value || !requests.length) return;
    void runChange(
      async () => {
        try {
          await bridge.updateSkills(requests);
          completed(
            `Updated ${skillSummary(requests.map(({ skillName }) => skillName))}.`
          );
        } finally {
          void checks.refreshWait();
        }
      },
      (message) => `Loadout couldn't apply the update: ${message}`,
      "Updating Skills…"
    );
  }

  function finishTurningOn(
    target: Target,
    outcome: TurnedOnSkills,
    undo?: (turnedOn: string[]) => void
  ) {
    const { turnedOn, leftAlone } = outcome;
    const own = leftAlone.filter(({ kind }) => kind === "unmanaged-skill");
    ownVersions.value = own.length
      ? {
          targetId: target.id,
          skillNames: own.map(({ skillName }) => skillName),
        }
      : undefined;
    const report = describeTurnedOnSkills(outcome, target);
    if (report)
      notify({
        id: `turned-on:${target.id}`,
        ...report,
        action:
          undo && turnedOn.length
            ? {
                label: "Undo",
                disabled: () => !idle(),
                run: () => undo(turnedOn),
              }
            : undefined,
      });
  }

  function undoTurningOn(
    target: Target,
    skillNames: string[],
    previousChoice?: SkillChoice | null
  ) {
    ownVersions.value = undefined;
    void runChange(
      async () => {
        const { keptModifiedCopies: kept } = await bridge.turnOffSkills({
          targetId: target.id,
          skillNames,
          previousChoice,
        });
        announceChange(
          `Turned off ${skillSummary(skillNames)} in ${target.name}.` +
            (kept.length
              ? ` ${conjunction.format(kept)} stayed on because of edits made there.`
              : "")
        );
      },
      (message) =>
        `Loadout couldn't turn off Skills in ${target.name}: ${message}`
    );
  }

  function chooseSkills(target: Target, choice: SkillChoice) {
    void runChange(async () => {
      const outcome = await bridge.chooseTargetSkills(target.id, choice);
      if (!outcome.turnedOn.length)
        announceChange(`Saved your choice for ${target.name}.`);
      const { skillChoice = null } = target;
      finishTurningOn(target, outcome, (turnedOn) =>
        undoTurningOn(target, turnedOn, skillChoice)
      );
    }, describeBulkFailure(target));
  }

  function turnOnSkills(
    target: Target,
    skillNames: string[],
    overwriteUnmanagedSkills = false
  ) {
    void runChange(async () => {
      const outcome = await bridge.turnOnSkills({
        targetId: target.id,
        skillNames,
        overwriteUnmanagedSkills,
      });
      finishTurningOn(
        target,
        outcome,
        // A replaced version is gone for good.
        overwriteUnmanagedSkills
          ? undefined
          : (turnedOn) => undoTurningOn(target, turnedOn)
      );
    }, describeBulkFailure(target));
  }

  function setTargetEnabled(target: Target, enabled: boolean) {
    if (!enabled && target.managedSkillCount > 0)
      return ask({ kind: "stop-managing", target });
    saveTargetEnabled(target, enabled);
  }

  // A Skill may have arrived since the count was read, so ask first after all.
  function saveTargetEnabled(
    target: Target,
    enabled: boolean,
    keepCopies = false
  ) {
    void runChange(
      async () => {
        const updated = await bridge.setTargetEnabled(
          target.id,
          enabled,
          enabled || keepCopies ? undefined : { onlyIfEmpty: true }
        );
        if (!enabled && updated.enabled)
          return { kind: "stop-managing", target: updated };
        announceChange(
          `Loadout ${updated.enabled ? "started" : "stopped"} managing Skills for ${updated.name}.`
        );
      },
      (message) =>
        `Loadout couldn't save your choice for ${target.name}: ${message}`
    );
  }

  function clearTarget(target: Target, stopManaging: boolean) {
    void runChange(
      async () => {
        const cleanup = await bridge.removeManagedSkillsFromTarget({
          targetId: target.id,
          disableTarget: stopManaging,
          expectedManagedSkillCount: target.managedSkillCount,
        });
        notify({
          id: `cleanup:${target.id}`,
          kind: cleanup.keptModifiedCopies.length ? "info" : "success",
          message: describeCleanup(cleanup),
        });
      },
      (message) =>
        stopManaging
          ? `Loadout couldn't stop managing Skills for ${target.name}: ${message}`
          : `Loadout couldn't turn off the Skills in ${target.name}: ${message}`
    );
  }

  // Opening something elsewhere never interrupts a change or a question.
  async function open(id: string, what: string, launch: () => Promise<void>) {
    try {
      await launch();
      dismiss(id);
    } catch (error) {
      notify({
        id,
        kind: "error",
        message: `Loadout couldn't open ${what}: ${messageOf(error)}`,
      });
    }
  }

  function openTargetFolder({ id, name }: Target) {
    void open(`open-folder:${id}`, `the ${name} Skills Folder`, () =>
      bridge.openTargetSkillsFolder(id)
    );
  }

  function openOutsideSkill({ name, target }: UnmanagedSkill) {
    void open(`open-outside:${target.id}/${name}`, `the ${name} folder`, () =>
      bridge.openUnmanagedSkillFolder({ targetId: target.id, name })
    );
  }

  function openSource({ name }: LibrarySkill) {
    void open(`open-source:${name}`, `${name} on GitHub`, () =>
      bridge.openSkillSource(name)
    );
  }

  function openChanges(skill: LibrarySkill) {
    if (!hasAvailableUpdate(skill)) return;
    const { commitSha } = skill.update;
    void open(
      `open-changes:${skill.name}`,
      `the changes to ${skill.name}`,
      () => bridge.openSkillChanges(skill.name, commitSha)
    );
  }

  // Everything the Updates screen asks the user to decide.
  const decisionCount = computed(
    () =>
      skills.value.filter(
        (skill) => hasAvailableUpdate(skill) || hasDrift(skill)
      ).length
  );

  return {
    state,
    skills,
    targets,
    enabledTargets,
    outsideSkills,
    ownVersions,
    listShown,
    busy,
    choiceOn,
    decisionCount,
    checks,
    installs,
    phase: () => activity.value.kind,
    problemOn,
    refresh,
    retry,
    ask,
    settle: () => settle(),
    setSkillActive,
    setSkillActiveEverywhere,
    restoreCopies,
    keepEdits,
    leaveOff,
    removeFromLibrary,
    deleteOutsideSkill,
    updateSkills,
    chooseSkills,
    turnOnSkills,
    setTargetEnabled,
    keepCopiesAndStop: (target: Target) =>
      saveTargetEnabled(target, false, true),
    clearTarget,
    openTargetFolder,
    openOutsideSkill,
    openSource,
    openChanges,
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
