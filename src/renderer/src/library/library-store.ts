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
  FolderVersion,
  LibraryOverview,
  LibrarySkill,
  PlacementConflict,
  Destination,
  ScreenId,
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
import { joinNames } from "../join-names";
import { useLoadoutBridge } from "../loadout-bridge";
import { useToasts } from "../toasts";
import { useUpdateCheckFeedback } from "../updates/update-check-feedback";
import { reviseChoice, type PendingChoice } from "./pending-choice";
import { useSkillInstalls } from "./skill-installs";
import { countOn, editsAmong, namesOf, type SkillEdits } from "./skill-places";
import { hasAvailableUpdate, type UpdatableSkill } from "./skill-status";
import { describeTurnedOnSkills } from "./turned-on-skills";

// Shown where the change started.
interface Problem {
  screen: Destination;
  message: string;
}

type Activity =
  | { kind: "idle"; problem?: Problem }
  | { kind: "working"; screen: Destination; progress?: string };

type LibraryState =
  | { view: "loading" }
  | { view: "failed"; message: string }
  | { view: "loaded"; overview: LibraryOverview; activity: Activity };

// What a change leaves behind: nothing, or a question that needs an answer.
type Outcome = PendingChoice | void;

export type OwnVersion = Extract<
  PlacementConflict,
  { kind: "unmanaged-skill" }
>;

interface Shell {
  screen: Readonly<Ref<ScreenId>>;
  openUpdates(): void;
  signIn(): void;
}

function skillSummary(names: string[]) {
  return names.length === 1 ? names[0]! : countLabel(names.length, "Skill");
}

function describeBulkFailure(target: Target) {
  return (message: string) =>
    `Loadout couldn't turn on Skills in ${target.name}: ${message}`;
}

const undoToast = (targetId: Target["id"]) => `turned-on:${targetId}`;

function describeStillOn(skill: LibrarySkill, places: Target[]) {
  return `${skill.name} is still on in ${namesOf(places)} because it was edited there.`;
}

function describeCleanup({
  target,
  removedSkills,
  keptModifiedCopies: kept,
}: TargetCleanup) {
  const { length } = removedSkills;
  const sentences = [
    `Loadout stopped managing Skills for ${target.name}${length ? ` and deleted ${countLabel(length, "Skill")} there` : ""}.`,
  ];
  if (kept.length)
    sentences.push(
      `${joinNames(kept)} ${kept.length === 1 ? "was" : "were"} edited there, so Loadout left ${kept.length === 1 ? "it" : "them"} in place.`
    );
  return sentences.join(" ");
}

function describeTurnedOff(
  target: Target,
  skillNames: string[],
  kept: string[]
) {
  const off = skillNames.filter((name) => !kept.includes(name));
  const sentences = [];
  if (off.length)
    sentences.push(`Turned off ${skillSummary(off)} in ${target.name}.`);
  if (kept.length)
    sentences.push(
      `${joinNames(kept)} ${kept.length === 1 ? "is still on because it was" : "are still on because they were"} edited there.`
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
  // Updates is a page of the Library, but keeps its own questions and problems.
  const updatesShown = shallowRef(false);
  const currentPlace = computed<Destination>(() =>
    shell.screen.value === "library" && updatesShown.value
      ? "updates"
      : shell.screen.value
  );
  // Why the last scheduled check failed, until another one finishes.
  const scheduledProblem = shallowRef("");
  // Asked on the screen where the change started, once the user is there.
  const questions = shallowRef<Partial<Record<Destination, PendingChoice>>>({});
  // Skills left alone because the AI tool already has its own version.
  const leftAlone = shallowRef<Partial<Record<Target["id"], OwnVersion[]>>>({});
  // AI tools whose page lists the Skills even while none is on, because the user
  // is picking them. The rest ask which ones they should get.
  const pickedByHand = shallowRef<ReadonlySet<Target["id"]>>(new Set());
  function pickByHand(targetId: Target["id"]) {
    pickedByHand.value = new Set([...pickedByHand.value, targetId]);
  }
  function askWhichSkills(targetId: Target["id"]) {
    pickedByHand.value = new Set(
      [...pickedByHand.value].filter((id) => id !== targetId)
    );
  }
  // What each AI tool's Undo would still turn off.
  const undoable = new Map<Target["id"], Set<string>>();

  const overview = computed(() =>
    state.value.view === "loaded" ? state.value.overview : undefined
  );
  const skills = computed(() => overview.value?.skills ?? []);
  const targets = computed(() => overview.value?.targets ?? []);
  const enabledTargets = computed(() =>
    targets.value.filter((target) => target.enabled)
  );
  const unmanagedSkills = computed(() => overview.value?.unmanagedSkills ?? []);
  const activity = computed<Activity>(() =>
    state.value.view === "loaded" ? state.value.activity : { kind: "idle" }
  );
  const busy = computed(() => activity.value.kind === "working");
  // Nothing can be answered until the change under way is done.
  function choiceOn(screen: Destination) {
    return busy.value ? undefined : questions.value[screen];
  }
  function phaseOn(screen: Destination) {
    const { value } = activity;
    if (value.kind === "working" && value.screen === screen) return "working";
    return questions.value[screen] ? "choosing" : "idle";
  }
  // A question waiting on another screen doesn't hold up this one.
  const idle = () =>
    state.value.view === "loaded" &&
    !busy.value &&
    !questions.value[currentPlace.value];
  useAnnouncement(() =>
    activity.value.kind === "working" ? activity.value.progress : undefined
  );

  function problemOn(screen: Destination) {
    if (state.value.view === "failed") return state.value.message;
    const { value } = activity;
    if (value.kind === "idle" && value.problem?.screen === screen)
      return value.problem.message;
    return screen === "updates" ? scheduledProblem.value : "";
  }

  function completed(message: string) {
    notify({ id: `library:${message}`, kind: "success", message });
  }

  function setQuestion(screen: Destination, choice?: PendingChoice) {
    questions.value = { ...questions.value, [screen]: choice };
  }
  function settle() {
    setQuestion(currentPlace.value);
  }

  function showOverview(next: LibraryOverview, problem?: Problem) {
    state.value = {
      view: "loaded",
      overview: next,
      activity: { kind: "idle", problem },
    };
    questions.value = Object.fromEntries(
      Object.entries(questions.value).map(([screen, choice]) => [
        screen,
        choice && reviseChoice(choice, next),
      ])
    );
  }
  // Refreshes what is on screen without withdrawing a problem shown there.
  function refreshOverview(next: LibraryOverview) {
    const { value } = activity;
    showOverview(next, value.kind === "idle" ? value.problem : undefined);
  }

  const readOverview = () => bridge.getLibraryOverview();

  const checks = useUpdateCheckFeedback({
    skills: () => overview.value?.skills,
    idle,
    readOverview,
    applyOverview(next) {
      if (state.value.view === "loaded") refreshOverview(next);
    },
    scheduledError(message = "") {
      scheduledProblem.value = message;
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
    (_, next) => refreshOverview(next)
  );

  async function load(problem?: Problem) {
    background.clearPending();
    try {
      showOverview(await readOverview(), problem);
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
      if (state.value === shown && idle()) refreshOverview(next);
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
    if (state.value.view !== "loaded" || !idle()) return;
    // Starting something else answers a problem.
    state.value = { ...state.value, activity: { kind: "idle" } };
    setQuestion(currentPlace.value, choice);
  }

  async function runChange(
    change: () => Promise<Outcome>,
    describeFailure: (message: string) => string,
    progress?: string
  ) {
    if (state.value.view !== "loaded" || busy.value) return;
    const screen = currentPlace.value;
    setQuestion(screen);
    state.value = {
      ...state.value,
      activity: { kind: "working", screen, progress },
    };
    let problem: Problem | undefined;
    try {
      const choice = await change();
      if (choice) {
        if (state.value.view === "loaded")
          state.value = { ...state.value, activity: { kind: "idle" } };
        setQuestion(screen, choice);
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
      | { active: true; replacing?: FolderVersion }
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
          return {
            kind: "replace-own-version",
            skill,
            target,
            version: outcome.version,
          };
        keepFromUndo(skill, [target]);
        announceChange(
          `${skill.name} ${change.active ? "on" : "off"} in ${target.name}.`
        );
      },
      (message) =>
        `Loadout couldn't change ${skill.name} in ${target.name}: ${message}`
    );
  }

  function reportSkipped(skill: LibrarySkill, message: string) {
    notify({ id: `skipped:${skill.name}`, kind: "info", message });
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
          if (outcome.kind === "changed") keepFromUndo(skill, [target]);
          else skipped.push(target);
        }
        if (skipped.length < places.length)
          announceChange(
            `${skill.name} ${active ? "on" : "off"} in ${countLabel(places.length - skipped.length, "AI tool")}.`
          );
        if (skipped.length)
          reportSkipped(
            skill,
            active
              ? `${namesOf(skipped)} already ${skipped.length === 1 ? "has its" : "have their"} own ${skill.name}, so Loadout left it alone.`
              : describeStillOn(skill, skipped)
          );
      },
      (message) => `Loadout couldn't change ${skill.name}: ${message}`
    );
  }

  async function discardEdits(
    { name }: LibrarySkill,
    places: TargetReference[]
  ) {
    for (const { id } of places)
      await bridge.restoreTargetCopy({
        skillName: name,
        targetId: id,
        overwriteModifiedCopy: true,
      });
  }

  async function stopManagingCopies(
    { name }: LibrarySkill,
    places: TargetReference[]
  ) {
    for (const { id } of places)
      await bridge.stopManagingTargetCopy({ skillName: name, targetId: id });
  }

  function replaceEdits(skill: LibrarySkill, places: TargetReference[]) {
    void runChange(
      async () => {
        await discardEdits(skill, places);
        keepFromUndo(skill, places);
        completed(
          `Replaced ${skill.name} in ${namesOf(places)} with the version in your Library.`
        );
      },
      (message) =>
        `Loadout couldn't replace ${skill.name} in ${namesOf(places)}: ${message}`
    );
  }

  function keepEdits(skill: LibrarySkill, places: TargetReference[]) {
    void runChange(
      async () => {
        await stopManagingCopies(skill, places);
        keepFromUndo(skill, places);
        completed(
          `Kept the edits to ${skill.name} in ${namesOf(places)}. Loadout no longer updates ${places.length === 1 ? "that copy" : "those copies"}.`
        );
      },
      (message) =>
        `Loadout couldn't keep the edits to ${skill.name}: ${message}`
    );
  }

  function removeFromLibrary(skill: LibrarySkill) {
    void runChange(
      async () => {
        const { keptModifiedCopies: kept } =
          await bridge.removeSkillFromLibrary(skill.name);
        keepFromUndo(skill, targets.value);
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

  function deleteUnmanagedSkill(skill: UnmanagedSkill) {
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

  // Never touches edited copies. What happens to those comes afterwards, so a
  // failed update can't cost anyone their edits.
  function installUpdates(
    some: UpdatableSkill[],
    settleEdits?: () => Promise<string | void>
  ) {
    void runChange(
      async () => {
        try {
          await bridge.updateSkills(
            some.map(({ name, update: { commitSha } }) => ({
              skillName: name,
              commitSha,
            }))
          );
          const settled = await settleEdits?.();
          completed(
            [`Updated ${skillSummary(some.map(({ name }) => name))}.`, settled]
              .filter(Boolean)
              .join(" ")
          );
        } finally {
          void checks.refreshWait();
        }
      },
      (message) => `Loadout couldn't apply the update: ${message}`,
      "Updating Skills…"
    );
  }

  function updateSkills(some: UpdatableSkill[]) {
    if (busy.value || checks.checking.value || !some.length) return;
    const edits = editsAmong(some, enabledTargets.value);
    if (!edits.length) installUpdates(some);
    else if (some.length > 1) ask({ kind: "update-all", skills: some, edits });
    else ask({ kind: "resolve-edits", ...edits[0]!, updating: true });
  }

  function updateReplacingEdits(some: UpdatableSkill[], edits: SkillEdits[]) {
    installUpdates(some, async () => {
      for (const { skill, targets: places } of edits) {
        await discardEdits(skill, places);
        keepFromUndo(skill, places);
      }
    });
  }

  function updateKeepingEdits(
    skill: UpdatableSkill,
    places: TargetReference[]
  ) {
    installUpdates([skill], async () => {
      await stopManagingCopies(skill, places);
      keepFromUndo(skill, places);
      return `Loadout no longer updates the ${places.length === 1 ? "copy" : "copies"} in ${namesOf(places)}.`;
    });
  }

  function hasOwnVersion(skillName: string, { id }: Pick<Target, "id">) {
    return unmanagedSkills.value.some(
      ({ name, placementName = name, target }) =>
        placementName === skillName && target.id === id
    );
  }
  function leaveAlone(target: Target, versions: OwnVersion[]) {
    leftAlone.value = { ...leftAlone.value, [target.id]: versions };
  }
  // The ones left alone that the user still has to decide about.
  function ownVersionsIn(target: Target) {
    return (leftAlone.value[target.id] ?? []).filter(({ skillName }) =>
      hasOwnVersion(skillName, target)
    );
  }

  // What the user has since decided about one Skill is no longer Undo's.
  function keepFromUndo({ name }: LibrarySkill, places: TargetReference[]) {
    for (const { id } of places) {
      const names = undoable.get(id);
      if (names?.delete(name) && !names.size) forgetUndo(id);
    }
  }
  function forgetUndo(targetId: Target["id"]) {
    undoable.delete(targetId);
    dismiss(undoToast(targetId));
  }

  function finishTurningOn(
    target: Target,
    outcome: TurnedOnSkills,
    undo?: () => void
  ) {
    const { turnedOn } = outcome;
    leaveAlone(
      target,
      outcome.leftAlone.filter(
        (conflict): conflict is OwnVersion =>
          conflict.kind === "unmanaged-skill"
      )
    );
    if (undo) undoable.set(target.id, new Set(turnedOn));
    const report = describeTurnedOnSkills(outcome, target);
    if (report)
      notify({
        id: undoToast(target.id),
        ...report,
        action:
          undo && turnedOn.length
            ? {
                label: "Undo",
                disabled: () => !idle(),
                run: undo,
              }
            : undefined,
      });
  }

  function undoTurningOn(target: Target) {
    const skillNames = [...(undoable.get(target.id) ?? [])];
    undoable.delete(target.id);
    leaveAlone(target, []);
    void runChange(
      async () => {
        const { keptModifiedCopies: kept } = await bridge.turnOffSkills({
          targetId: target.id,
          skillNames,
        });
        askWhichSkills(target.id);
        announceChange(describeTurnedOff(target, skillNames, kept));
      },
      (message) =>
        `Loadout couldn't turn off Skills in ${target.name}: ${message}`
    );
  }

  // A newer change to the AI tool leaves an earlier Undo nothing to go back to.
  function changeMany(target: Target, change: () => Promise<void>) {
    return runChange(() => {
      forgetUndo(target.id);
      return change();
    }, describeBulkFailure(target));
  }

  async function turnOnSkills(
    target: Target,
    skillNames: string[],
    replacing?: OwnVersion[]
  ) {
    let answered = false;
    await changeMany(target, async () => {
      const outcome = await bridge.turnOnSkills({
        targetId: target.id,
        skillNames,
        replacing: replacing?.map(({ skillName, version }) => ({
          skillName,
          version,
        })),
      });
      finishTurningOn(
        target,
        outcome,
        // A replaced version is gone for good.
        replacing ? undefined : () => undoTurningOn(target)
      );
      const changed = outcome.leftAlone
        .filter(({ kind }) => replacing && kind === "unmanaged-skill")
        .map(({ skillName }) => skillName);
      if (changed.length)
        notify({
          id: `changed-since:${target.id}`,
          kind: "info",
          message: `${target.name}’s own ${joinNames(changed)} changed since you chose, so Loadout left ${changed.length === 1 ? "it" : "them"} alone. Choose again.`,
        });
      answered = true;
    });
    // Even if every one was left alone, the list is where that is settled.
    if (answered) pickByHand(target.id);
  }

  function turnOffSkills(target: Target, skillNames: string[]) {
    void runChange(
      async () => {
        forgetUndo(target.id);
        const { keptModifiedCopies: kept } = await bridge.turnOffSkills({
          targetId: target.id,
          skillNames,
        });
        notify({
          id: `turned-off:${target.id}`,
          kind: kept.length ? "info" : "success",
          message: describeTurnedOff(target, skillNames, kept),
        });
      },
      (message) =>
        `Loadout couldn't turn off Skills in ${target.name}: ${message}`
    );
  }

  function setTargetEnabled(target: Target, enabled: boolean) {
    if (!enabled && countOn(skills.value, target))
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
        if (!enabled && updated.enabled) {
          const next = await readOverview();
          if (state.value.view === "loaded")
            state.value = { ...state.value, overview: next };
          return { kind: "stop-managing", target: updated };
        }
        announceChange(
          `Loadout ${updated.enabled ? "started" : "stopped"} managing Skills for ${updated.name}.`
        );
      },
      (message) =>
        `Loadout couldn't save your choice for ${target.name}: ${message}`
    );
  }

  // Only while none of them can have Skills, so there's nothing to ask about.
  function setTargetsEnabled(some: Target[], enabled: boolean) {
    void runChange(
      async () => {
        for (const { id } of some)
          await bridge.setTargetEnabled(
            id,
            enabled,
            enabled ? undefined : { onlyIfEmpty: true }
          );
        announceChange(
          `Loadout ${enabled ? "started" : "stopped"} managing Skills for ${countLabel(some.length, "AI tool")}.`
        );
      },
      (message) =>
        `Loadout couldn't save your choice for every AI tool: ${message}`
    );
  }

  function removeCopiesAndStop(target: Target) {
    void runChange(
      async () => {
        forgetUndo(target.id);
        const cleanup = await bridge.removeManagedSkillsFromTarget({
          targetId: target.id,
          disableTarget: true,
          expectedManagedSkillCount: target.managedSkillCount,
        });
        notify({
          id: `cleanup:${target.id}`,
          kind: cleanup.keptModifiedCopies.length ? "info" : "success",
          message: describeCleanup(cleanup),
        });
      },
      (message) =>
        `Loadout couldn't stop managing Skills for ${target.name}: ${message}`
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

  function openUnmanagedSkill({ name, target }: UnmanagedSkill) {
    void open(`open-unmanaged:${target.id}/${name}`, `the ${name} folder`, () =>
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

  const newVersionCount = computed(
    () => skills.value.filter(hasAvailableUpdate).length
  );

  return {
    state,
    skills,
    targets,
    enabledTargets,
    unmanagedSkills,
    hasOwnVersion,
    ownVersionsIn,
    keepOwnVersions: (target: Target) => leaveAlone(target, []),
    listShown,
    updatesShown,
    currentPlace,
    busy,
    choiceOn,
    phaseOn,
    newVersionCount,
    checks,
    installs,
    problemOn,
    retry,
    ask,
    settle,
    setSkillActive,
    setSkillActiveEverywhere,
    replaceEdits,
    keepEdits,
    removeFromLibrary,
    deleteUnmanagedSkill,
    updateSkills,
    updateUnedited: (some: UpdatableSkill[]) => installUpdates(some),
    updateReplacingEdits,
    updateKeepingEdits,
    pickedByHand,
    pickByHand,
    turnOnSkills,
    turnOffSkills,
    setTargetEnabled,
    setTargetsEnabled,
    keepCopiesAndStop: (target: Target) =>
      saveTargetEnabled(target, false, true),
    removeCopiesAndStop,
    openTargetFolder,
    openUnmanagedSkill,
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
