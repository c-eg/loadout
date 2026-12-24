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
  ActiveTarget,
  FolderVersion,
  LibraryOverview,
  LibrarySkill,
  PlacementConflict,
  Destination,
  ScreenId,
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
import { joinNames } from "../join-names";
import { useLoadoutBridge } from "../loadout-bridge";
import { useToasts, type Toast } from "../toasts";
import { useUpdateCheckFeedback } from "../updates/update-check-feedback";
import {
  askAboutUpdating,
  reviseChoice,
  type PendingChoice,
} from "./pending-choice";
import { useSkillInstalls } from "./skill-installs";
import {
  copyIn,
  editedIn,
  isEdited,
  isOn,
  mayHaveOwnVersion,
  namesOf,
  namesOn,
  ownVersionIn,
} from "./skill-places";
import { hasAvailableUpdate, type UpdatableSkill } from "./skill-status";
import { describeTurnedOnSkills } from "./turned-on-skills";

type Activity =
  | { kind: "idle" }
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

function firstNames(names: string[]) {
  return joinNames(
    names.length > 5
      ? [...names.slice(0, 4), `${names.length - 4} more`]
      : names
  );
}

function describeBulkFailure(target: Target) {
  return (message: string) =>
    `Loadout couldn't turn on Skills in ${target.name}: ${message}`;
}

const undoToast = (targetId: Target["id"]) => `turned-on:${targetId}`;

function describeStillOn(skill: LibrarySkill, places: TargetReference[]) {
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
  // Asked on the screen where the change started, once the user is there. What
  // went wrong stays there too, until they do something else on that screen.
  const questions = shallowRef<Partial<Record<Destination, PendingChoice>>>({});
  const problems = shallowRef<Partial<Record<Destination, string>>>({});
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
    const problem = problems.value[screen];
    if (problem) return problem;
    return screen === "updates" ? scheduledProblem.value : "";
  }
  function setProblem(screen: Destination, message?: string) {
    problems.value = { ...problems.value, [screen]: message };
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

  // Said once each, for as long as they are true.
  const said = new Set<string>();
  function mention({
    leftovers = [],
    outdated = [],
    warnings = [],
  }: LibraryOverview) {
    const notes: Pick<Toast, "id" | "kind" | "message">[] = [
      ...leftovers.map(({ skillName, target, folder }) => ({
        id: `leftover:${folder}`,
        kind: "warning" as const,
        message: `Something was still using the old ${skillName} in ${target.name}, so Loadout couldn't delete all of it. The rest is in ${folder}.`,
      })),
      ...outdated.map(({ skillNames, target, reason }) => ({
        id: `outdated:${target.id}/${skillNames.join("/")}:${reason}`,
        kind: "warning" as const,
        message: `Loadout couldn't bring ${firstNames(skillNames)} up to date in ${target.name}: ${reason}`,
      })),
      // Two can say the same. They are never taken off the list.
      ...warnings.map((message, index) => ({
        id: `files:${index}`,
        kind: "error" as const,
        message,
      })),
    ];
    for (const old of said)
      if (!notes.some(({ id }) => id === old)) {
        said.delete(old);
        dismiss(old);
      }
    for (const note of notes) {
      if (said.has(note.id)) continue;
      said.add(note.id);
      notify(note);
    }
  }

  function showOverview(
    next: LibraryOverview,
    shown: Activity = { kind: "idle" }
  ) {
    mention(next);
    state.value = { view: "loaded", overview: next, activity: shown };
    questions.value = Object.fromEntries(
      Object.entries(questions.value).map(([screen, choice]) => [
        screen,
        choice && reviseChoice(choice, next),
      ])
    );
    // What has been settled doesn't come back later.
    leftAlone.value = Object.fromEntries(
      Object.entries(leftAlone.value).map(([id, versions]) => [
        id,
        versions.filter(({ skillName, target }) =>
          mayHaveOwnVersion(next, skillName, target)
        ),
      ])
    );
  }

  const readOverview = () => bridge.getLibraryOverview();
  // Reads again if something newer has arrived by then, such as Skills that were
  // added meanwhile.
  async function readLatest(): Promise<LibraryOverview> {
    const shown = state.value;
    const next = await readOverview().catch((error: unknown) => {
      if (state.value === shown) throw error;
    });
    return next && state.value === shown ? next : readLatest();
  }

  const checks = useUpdateCheckFeedback({
    skills: () => overview.value?.skills,
    idle,
    // Whatever else has arrived since the read began is newer.
    async readOverview() {
      const shown = state.value;
      const next = await readOverview();
      return {
        ...next,
        apply() {
          if (state.value !== shown) return false;
          if (shown.view === "loaded") showOverview(next);
          return true;
        },
      };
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
    (_, next) => showOverview(next)
  );

  // What went wrong is only explained once the user can do something about it.
  async function load(problem?: { screen: Destination; message: string }) {
    background.clearPending();
    try {
      showOverview(await readLatest());
    } catch (error) {
      state.value = {
        view: "failed",
        message: `Loadout couldn't open your Library: ${messageOf(error)}`,
      };
    }
    if (problem) setProblem(problem.screen, problem.message);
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
      if (state.value === shown && idle()) showOverview(next);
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
          overview: {
            ...current,
            skills: [...current.skills, ...missing],
            upToDate: undefined,
          },
        };
    }
    background.request();
  }

  function ask(choice: PendingChoice) {
    if (!idle()) return;
    setProblem(currentPlace.value);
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
    setProblem(screen);
    state.value = {
      ...state.value,
      activity: { kind: "working", screen, progress },
    };
    let problem: Parameters<typeof load>[0];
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

  // For a question about how things are now, while a change is under way.
  async function rereadOverview() {
    const next = await readLatest();
    showOverview(next, activity.value);
    return next;
  }

  // The change says when it needs a choice, so nothing can alter the files
  // between a check and the change itself.
  function setSkillActive(
    skill: LibrarySkill,
    target: Target,
    change:
      | { active: true; replacing?: FolderVersion }
      | { active: false; deleting?: FolderVersion }
  ) {
    const again = !!(change.active ? change.replacing : change.deleting);
    void runChange(
      async () => {
        const outcome = await bridge.setSkillActiveInTarget({
          skillName: skill.name,
          targetId: target.id,
          ...change,
        });
        if (outcome.kind !== "changed")
          return {
            kind:
              outcome.kind === "modified-copy"
                ? "turn-off-edited"
                : "replace-own-version",
            skill,
            target,
            version: outcome.version,
            again,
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
        const { leftAlone: conflicts } = await bridge.setSkillActiveInTargets({
          skillName: skill.name,
          targetIds: places.map(({ id }) => id),
          active,
        });
        const skipped = conflicts.map(({ target }) => target);
        const changed = places.filter(
          (place) => !skipped.some(({ id }) => id === place.id)
        );
        keepFromUndo(skill, changed);
        if (changed.length)
          announceChange(
            `${skill.name} ${active ? "on" : "off"} in ${countLabel(changed.length, "AI tool")}.`
          );
        const explanations = conflicts.flatMap((conflict) =>
          conflict.kind === "blocked" ? [conflict.explanation] : []
        );
        const own = conflicts
          .filter(({ kind }) => kind === "unmanaged-skill")
          .map(({ target }) => target);
        if (own.length)
          explanations.unshift(
            `${namesOf(own)} already ${own.length === 1 ? "has its" : "have their"} own ${skill.name}, so Loadout left it alone.`
          );
        if (skipped.length)
          reportSkipped(
            skill,
            active ? explanations.join(" ") : describeStillOn(skill, skipped)
          );
      },
      (message) => `Loadout couldn't change ${skill.name}: ${message}`
    );
  }

  function replaceEdits(skill: LibrarySkill, copy: ActiveTarget) {
    void runChange(
      async () => {
        const outcome = await bridge.restoreTargetCopy({
          skillName: skill.name,
          targetId: copy.id,
          replacing: copy.version,
        });
        if (outcome.kind !== "changed") {
          const { version } = outcome;
          return {
            kind: "resolve-edits",
            skill,
            copy: { ...copy, version },
            again: true,
          };
        }
        keepFromUndo(skill, [copy]);
        // The user may have deleted it by now, or undone the edits.
        if (isOn(outcome.skill, copy))
          completed(
            `Replaced ${skill.name} in ${copy.name} with the version in your Library.`
          );
      },
      (message) =>
        `Loadout couldn't replace ${skill.name} in ${copy.name}: ${message}`
    );
  }

  function keepEdits(skill: LibrarySkill, copy: ActiveTarget) {
    void runChange(
      async () => {
        const kept = await bridge.stopManagingTargetCopy({
          skillName: skill.name,
          targetId: copy.id,
        });
        keepFromUndo(skill, [copy]);
        if (!copyIn(kept, copy))
          completed(
            `Kept the edits to ${skill.name} in ${copy.name}. Loadout no longer updates that copy.`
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
          await bridge.removeSkillFromLibrary(
            skill.name,
            skill.activeTargets
              .filter(({ copy }) => copy === "synced")
              .map(({ id }) => id)
          );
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

  // Asks first, about the folder as it is at that moment.
  function deleteUnmanagedSkill(
    skill: UnmanagedSkill,
    agreedVersion?: FolderVersion
  ) {
    void runChange(
      async () => {
        const outcome = await bridge.removeUnmanagedSkill({
          targetId: skill.target.id,
          name: skill.name,
          agreedVersion,
        });
        if (outcome.kind !== "removed")
          return {
            kind: "delete-unmanaged-skill",
            skill,
            version: outcome.version,
            again: agreedVersion !== undefined,
          };
        // Whatever turns up under that name later is another one.
        const { id } = skill.target;
        leftAlone.value = {
          ...leftAlone.value,
          [id]: (leftAlone.value[id] ?? []).filter(
            ({ skillName }) => skillName !== (skill.placementName ?? skill.name)
          ),
        };
        completed(`Deleted ${skill.name} from ${skill.target.name}.`);
      },
      (message) =>
        `Loadout couldn't delete ${skill.name} from ${skill.target.name}: ${message}`
    );
  }

  // Updates all of them, or none while some have edits the user hasn't decided
  // about. Those can be newer than what is on screen.
  function installUpdates(
    some: UpdatableSkill[],
    answer?: NonNullable<SkillUpdateRequest["edits"]>["answer"]
  ) {
    const names = some.map(({ name }) => name);
    void runChange(
      async () => {
        try {
          const outcome = await bridge.updateSkills(
            some.map((skill) => ({
              skillName: skill.name,
              commitSha: skill.update.commitSha,
              ...(answer &&
                isEdited(skill) && {
                  edits: {
                    answer,
                    copies: editedIn(skill).map(({ id, version }) => ({
                      targetId: id,
                      version,
                    })),
                  },
                }),
            }))
          );
          if (outcome.kind === "undecided") {
            const now = (await rereadOverview()).skills.filter(({ name }) =>
              names.includes(name)
            );
            const question = askAboutUpdating(
              now.filter(hasAvailableUpdate),
              !!answer
            );
            if (!question)
              throw new Error("The files changed at the same time. Try again.");
            return question;
          }
          for (const skill of some) keepFromUndo(skill, editedIn(skill));
          const { keptModifiedCopies: kept } = outcome;
          const message = [`Updated ${skillSummary(names)}.`];
          if (kept.length)
            message.push(
              `Loadout no longer updates the ${kept.length === 1 ? "copy" : "copies"} in ${namesOf(kept)}.`
            );
          completed(message.join(" "));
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
    const question = askAboutUpdating(some);
    if (question) ask(question);
    else installUpdates(some);
  }

  function hasOwnVersion(skillName: string, target: Pick<Target, "id">) {
    return !!ownVersionIn(unmanagedSkills.value, skillName, target);
  }
  function leaveAlone(target: Target, versions: OwnVersion[]) {
    leftAlone.value = { ...leftAlone.value, [target.id]: versions };
  }
  // The ones left alone that the user still has to decide about.
  function ownVersionsIn(target: Target) {
    return leftAlone.value[target.id] ?? [];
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
                name: `Undo turning on Skills in ${target.name}`,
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
    {
      replacing,
      asking = [],
    }: {
      replacing?: OwnVersion[];
      // Skills the user wants there that need an answer each, because the AI
      // tool has its own. They stay off until then.
      asking?: string[];
    } = {}
  ) {
    let answered = false;
    await changeMany(target, async () => {
      const own = asking.length
        ? await bridge.findPlacementConflicts(asking, [target.id])
        : [];
      const outcome: TurnedOnSkills = skillNames.length
        ? await bridge.turnOnSkills({
            targetId: target.id,
            skillNames,
            replacing: replacing?.map(({ skillName, version }) => ({
              skillName,
              version,
            })),
          })
        : { turnedOn: [], leftAlone: [] };
      outcome.leftAlone.push(...own);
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
          message: `${joinNames(changed)} changed since you chose, so Loadout left ${target.name}’s own ${changed.length === 1 ? "version" : "versions"} alone. Choose again.`,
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
    const skillNames = namesOn(skills.value, target);
    if (!enabled && skillNames.length)
      return ask({ kind: "stop-managing", target, skillNames });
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
          const { skills: now } = await rereadOverview();
          const skillNames = namesOn(now, updated);
          if (!skillNames.length)
            throw new Error("Its Skills changed at the same time. Try again.");
          return { kind: "stop-managing", target: updated, skillNames };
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

  // Refused if others are on there by now.
  function removeCopiesAndStop(target: Target, skillNames: string[]) {
    void runChange(
      async () => {
        forgetUndo(target.id);
        const cleanup = await bridge.removeManagedSkillsFromTarget({
          targetId: target.id,
          disableTarget: true,
          expectedSkills: skillNames,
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
    upToDate: computed(() => !!overview.value?.upToDate),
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
    installUpdates,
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
