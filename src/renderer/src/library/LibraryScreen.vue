<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  shallowRef,
  useTemplateRef,
  watch,
  watchEffect,
} from "vue";
import { messageOf } from "../../../shared/error-message";
import { useAnnouncement } from "../announcements";
import type {
  ActiveTarget,
  LibrarySkill,
  LibraryDestination,
  LibraryOverview,
  SkillUpdateRequest,
  Target,
  TargetReference,
  UnmanagedSkill,
} from "../../../shared/loadout-bridge";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";
import { useModalOpen } from "../dialogs/modal-state";
import { useDialogFocusRestoration } from "../dialogs/restore-dialog-focus";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useBackgroundRefresh } from "../background-refresh";
import { handOffLostFocus } from "../focus-handoff";
import { useLoadoutBridge, type GitHubAccess } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import { useToasts } from "../toasts";
import {
  useSkillInstalls,
  type InstallBatch,
  type InstallJob,
} from "./skill-installs";
import ReplaceSkillsDialog from "../targets/ReplaceSkillsDialog.vue";
import { reportTurnedOnSkills } from "../targets/turned-on-skills";
import AddSkillFlow from "./AddSkillFlow.vue";
import ManagedSkillList from "./ManagedSkillList.vue";
import ManagedSkillRow from "./ManagedSkillRow.vue";
import { hasAvailableUpdate, hasDrift } from "./skill-status";
import UnmanagedCollisionDialog from "./UnmanagedCollisionDialog.vue";
import UnmanagedSkillList from "./UnmanagedSkillList.vue";
import {
  reserveMessage,
  useUpdateCheckFeedback,
} from "./update-check-feedback";
import { countdownLabel } from "./update-check-wait";

type SkillLink = "Source" | "comparison";
type Feedback =
  | { kind: "none" }
  | { kind: "error" | "scheduled-error"; message: string }
  | { kind: "link-error"; skillName: string; link: SkillLink; message: string };

type PendingChoice =
  | {
      kind: "update-modified-copy";
      skillName: string;
      target: ActiveTarget;
      requests: SkillUpdateRequest[];
    }
  | { kind: "unmanaged-collision"; skill: LibrarySkill; target: Target }
  | { kind: "replace-skills"; target: Target; skillNames: string[] }
  | { kind: "turn-off-modified-copy"; skill: LibrarySkill; target: Target }
  | { kind: "discard-modified-copy"; skill: LibrarySkill; target: Target }
  | { kind: "remove-from-library"; skill: LibrarySkill; explanation: string }
  | { kind: "remove-unmanaged-skill"; skill: UnmanagedSkill };

type Activity =
  | { kind: "idle"; feedback: Feedback }
  | { kind: "working"; progress?: string }
  | { kind: "choosing"; choice: PendingChoice };

type ChangeOutcome =
  | Exclude<Activity, { kind: "working" }>
  | { kind: "completed"; describe: (unmanaged: UnmanagedSkill[]) => string };

type LibraryScreenState =
  | { view: "loading" }
  | { view: "loaded"; overview: LibraryOverview; activity: Activity }
  | { view: "adding"; overview: LibraryOverview; review?: InstallJob }
  | { view: "failed"; message: string };

const { visible, gitHubAccess } = defineProps<{
  visible: boolean;
  gitHubAccess?: GitHubAccess;
}>();
const emit = defineEmits<{
  // Another screen may show what this change touched.
  changed: [];
  inspectionChanged: [active: boolean];
  showTargets: [];
  signIn: [];
}>();

const bridge = useLoadoutBridge();
const { notify } = useToasts();
const announceInspection = useAnnouncement();
const announceSwitch = useAnnouncement();
const checkLabel = "Check for Updates";
const state = shallowRef<LibraryScreenState>({ view: "loading" });
const adding = computed(() => state.value.view === "adding");
const {
  rows: pending,
  enqueue,
  remove,
  acknowledge,
  backgroundProgress,
} = useSkillInstalls(
  onSkillsAdded,
  () => visible && !adding.value && !modalOpen.value
);
const reserved = computed(() => {
  const names = new Map<string, InstallJob | null>();
  for (const row of pending.value) names.set(row.skill.name, row.job);
  if ("overview" in state.value)
    for (const skill of state.value.overview.skills)
      names.set(skill.name, null);
  return names;
});
const installedSkills = computed(() => {
  if (!("overview" in state.value)) return [];
  const names = new Set(pending.value.map((row) => row.skill.name));
  return state.value.overview.skills.filter((s) => !names.has(s.name));
});
const gettingStarted = computed(
  () =>
    state.value.view === "loaded" &&
    !pending.value.length &&
    !state.value.overview.skills.length &&
    !state.value.overview.enabledTargets.length
);
const populated = computed(
  () =>
    state.value.view === "loaded" &&
    (state.value.overview.skills.length > 0 || pending.value.length > 0)
);
const heading = useTemplateRef("heading");
const library = useTemplateRef("library");
const addSkillFlow = useTemplateRef("addSkillFlow");
const addButton = useTemplateRef("addButton");
const managedList = useTemplateRef("managedList");
const showAll = useTemplateRef("showAll");
const waitTooltip = useTemplateRef("waitTooltip");
const waitDismissed = shallowRef(false);
const modalOpen = useModalOpen();

// A hover explanation can be open while focus is on a notification or menu.
// Only the visible tooltip gets the first Escape.
watchEffect((onCleanup) => {
  const tooltip = waitTooltip.value;
  if (!visible || !tooltip) return;
  waitDismissed.value = false;
  const dismissWait = (event: KeyboardEvent) => {
    // Chromium can still report :hover behind a newly opened dialog.
    if (
      event.key !== "Escape" ||
      modalOpen.value ||
      getComputedStyle(tooltip).display === "none"
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    waitDismissed.value = true;
  };
  document.addEventListener("keydown", dismissWait, true);
  onCleanup(() => document.removeEventListener("keydown", dismissWait, true));
});

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });
const noFeedback: Feedback = { kind: "none" };
const idle: ChangeOutcome = { kind: "idle", feedback: noFeedback };

function completed(message: string) {
  notify({ id: `library:${message}`, kind: "success", message });
}

function skillSummary(names: string[]) {
  return names.length === 1 ? names[0] : `${names.length} Skills`;
}

const availableUpdates = computed(() =>
  state.value.view === "loaded"
    ? state.value.overview.skills.filter(hasAvailableUpdate)
    : []
);

// Drift only shows up in enabled Targets, where Loadout checks copies.
const attentionNote = computed(() => {
  if (!("overview" in state.value)) return "";
  const { skills } = state.value.overview;
  const notes = [];
  if (pending.value.some((row) => row.job.stage.kind === "failed"))
    notes.push("Installation failed");
  if (skills.some(hasAvailableUpdate)) notes.push("Updates available");
  if (skills.some((skill) => hasDrift(skill)))
    notes.push("Skill copies need attention");
  return notes.join(". ");
});

const shownFeedback = computed(() =>
  state.value.view === "loaded" && state.value.activity.kind === "idle"
    ? state.value.activity.feedback
    : noFeedback
);
const errorMessage = computed(() => {
  if (state.value.view === "failed") {
    return state.value.message;
  }
  return shownFeedback.value.kind !== "none" ? shownFeedback.value.message : "";
});
const workingActivity = computed(() =>
  state.value.view === "loaded" && state.value.activity.kind === "working"
    ? state.value.activity
    : undefined
);
const working = computed(() => !!workingActivity.value);
useAnnouncement(() => workingActivity.value?.progress);
// An error above the list can push a still-focused row action out of view.
watch(errorMessage, async (message) => {
  const focused = document.activeElement;
  if (!message || !focused || !library.value?.contains(focused)) return;
  await nextTick();
  if (visible && document.activeElement === focused)
    focused.scrollIntoView?.({ block: "nearest" });
});
const pendingChoice = computed(() =>
  visible &&
  state.value.view === "loaded" &&
  state.value.activity.kind === "choosing"
    ? state.value.activity.choice
    : undefined
);

// Remember the next row or group before Vue detaches the current one.
function fallbackFor(focused: Element) {
  const row = focused.closest<HTMLElement>(".skill-row");
  const group = focused.closest(".repository-group");
  const next = row?.nextElementSibling ?? group?.nextElementSibling;
  const section = row?.closest(".unmanaged-skills");
  return () => {
    if (!visible) return;
    const destination = row?.isConnected ? row : next;
    const action = destination?.querySelector<HTMLButtonElement>(
      'button.skill-disclosure, .unmanaged-actions button, .repository-group > h2 button[aria-expanded="false"]'
    );
    if (
      action?.isConnected &&
      destination instanceof HTMLElement &&
      destination.style.display !== "none"
    ) {
      action.focus();
      return;
    }
    if (
      focused.matches('[role="switch"], .group-action') &&
      managedList.value?.focusClearFilters()
    )
      return;
    focusScreenHeading(
      section?.isConnected ? section.querySelector("h2") : heading.value
    );
  };
}

// The dialog owns restoration while it is open. Capture its fallback before
// the first question takes focus, including when more questions follow.
let dialogFallback: (() => void) | undefined;
function phase() {
  return state.value.view === "loaded" ? state.value.activity.kind : "idle";
}
useDialogFocusRestoration(phase, () =>
  dialogFallback ? dialogFallback() : focusScreenHeading(heading.value)
);
watch(phase, async (current, previous) => {
  if (previous === "idle") {
    const focused = document.activeElement;
    if (focused && library.value?.contains(focused))
      dialogFallback = fallbackFor(focused);
  }
  if (current === "idle") {
    await nextTick();
    dialogFallback = undefined;
  }
});

// Read focus immediately before replacing the overview. A pending operation
// can finish long after the user has moved to another control or screen.
watch(state, (current, previous) => {
  if (
    previous.view !== "loaded" ||
    (current.view !== "loaded" && current.view !== "failed")
  )
    return;
  if (current.view === "loaded" && previous.overview === current.overview)
    return;
  const focused = document.activeElement;
  if (current.view === "loaded" && focused?.closest(".pending-skill")) return;
  if (focused) void handOffLostFocus(library.value, fallbackFor(focused));
});

watch(pending, () => {
  const row = document.activeElement?.closest<HTMLElement>(".pending-skill");
  if (!row) return;
  const name = row.dataset.skill;
  void handOffLostFocus(library.value, () => {
    if (!visible || adding.value) return;
    const installed = Array.from(
      library.value?.querySelectorAll(".managed-skill-row") ?? []
    ).find((item) => item.getAttribute("aria-label") === name);
    const toggle =
      installed?.querySelector<HTMLButtonElement>(".skill-disclosure");
    if (toggle) toggle.focus({ preventScroll: true });
    else focusScreenHeading(heading.value);
  });
});
function readOverview(): Promise<LibraryOverview> {
  managedList.value?.beginRefresh();
  return bridge.getLibraryOverview();
}

const {
  wait,
  refreshWait,
  tick,
  checking,
  refreshingCheck,
  checkUnavailable,
  showProgress,
  checkForUpdates,
  inspection,
  inspect,
  showAllSkills,
} = useUpdateCheckFeedback({
  skills: () =>
    state.value.view === "loaded" ? state.value.overview.skills : undefined,
  idle: () =>
    state.value.view === "loaded" && state.value.activity.kind === "idle",
  readOverview,
  applyOverview(overview) {
    if (state.value.view === "loaded")
      state.value = { ...state.value, overview };
  },
  scheduledError(message) {
    if (message) settle({ kind: "scheduled-error", message });
    else if (shownFeedback.value.kind === "scheduled-error") settle(noFeedback);
  },
  signIn: () => emit("signIn"),
  async inspectionChanged(affected) {
    announceInspection(
      affected
        ? `Showing ${affected.length} affected ${affected.length === 1 ? "Skill" : "Skills"}.`
        : undefined
    );
    if (affected) managedList.value?.expandAffected(affected);
    emit("inspectionChanged", !!affected);
    if (!affected) return;
    await nextTick();
    showAll.value?.focus({ preventScroll: true });
  },
});

// A scheduled check can end inspection on its own. Speak the return only
// when the user chooses Show all Skills.
function leaveInspection() {
  showAllSkills();
  announceInspection("Returned to the Library.");
}

const background = useBackgroundRefresh(
  () =>
    !refreshingCheck.value &&
    state.value.view === "loaded" &&
    state.value.activity.kind === "idle"
      ? state.value
      : undefined,
  readOverview,
  (shown, overview) => {
    state.value = { ...shown, overview };
  }
);

async function loadLibrary(feedback = noFeedback) {
  background.clearPending();
  try {
    state.value = {
      view: "loaded",
      overview: await readOverview(),
      activity: { kind: "idle", feedback },
    };
  } catch (error) {
    state.value = {
      view: "failed",
      message: `Loadout couldn't open your Library: ${messageOf(error)}`,
    };
  }
}

// The window regained focus, or another screen changed what the Library shows.
// Loading again at once, so another request can't start a second retry that
// lands after the user has moved on.
function retryLoading() {
  state.value = { view: "loading" };
  void loadLibrary();
}

function refresh() {
  tick();
  void refreshWait();
  if (state.value.view === "failed") {
    retryLoading();
    return;
  }
  if (state.value.view === "adding") addSkillFlow.value?.refreshTargets();
  background.request();
}

// Shown again. Only a Library that couldn't open needs another read.
function revisit() {
  tick();
  if (state.value.view === "failed") retryLoading();
}
function focusFilters() {
  if (managedList.value) managedList.value.focusSearch();
  else focusScreenHeading(heading.value);
}
function focusHeading() {
  if (addSkillFlow.value) addSkillFlow.value.focusHeading();
  else if (!pendingChoice.value) focusScreenHeading(heading.value);
}

// A completion notification can arrive after focus returns to a Library row
// or while a new Skill is being chosen. The sticky footer moves up with it.
function revealRowFocus() {
  if (!visible) return;
  library.value
    ?.querySelector(
      ".managed-skill-row :focus-visible, .repository-group > h2 button:focus-visible, .add-skill :focus-visible:not(.install-footer *, dialog *)"
    )
    ?.scrollIntoView({ block: "nearest" });
}

// Leave a dialog or an in-progress change alone until its overview is current.
const destination = shallowRef<LibraryDestination>();
watchEffect(
  () => {
    const target = destination.value;
    if (
      !target ||
      !visible ||
      refreshingCheck.value ||
      state.value.view !== "loaded" ||
      state.value.activity.kind !== "idle"
    )
      return;
    destination.value = undefined;
    if (target.kind === "affected" && inspect(target.skills)) return;
    showAllSkills();
    if (target.kind === "updates") managedList.value?.showUpdates();
    else managedList.value?.resetFilters();
    focusHeading();
  },
  { flush: "post" }
);

defineExpose({
  openResult(target: LibraryDestination) {
    destination.value = target;
  },
  adding,
  backgroundProgress,
  attentionNote,
  revealRowFocus,
  refresh,
  revisit,
  focusFilters,
  focusHeading,
  refreshWait,
});

function settle(feedback: Feedback) {
  if (state.value.view !== "loaded") {
    return;
  }
  state.value = { ...state.value, activity: { kind: "idle", feedback } };
}

function askToChoose(choice: PendingChoice) {
  if (state.value.view !== "loaded" || state.value.activity.kind !== "idle") {
    return;
  }
  state.value = { ...state.value, activity: { kind: "choosing", choice } };
}

async function runChange(
  change: () => Promise<ChangeOutcome>,
  describeFailure: (message: string) => string,
  progress?: string
) {
  if (
    state.value.view !== "loaded" ||
    state.value.activity.kind === "working"
  ) {
    return;
  }
  state.value = { ...state.value, activity: { kind: "working", progress } };
  let outcome: ChangeOutcome;
  try {
    outcome = await change();
  } catch (error) {
    outcome = {
      kind: "idle",
      feedback: { kind: "error", message: describeFailure(messageOf(error)) },
    };
  }
  if (outcome.kind === "choosing") {
    if (state.value.view === "loaded") {
      state.value = { ...state.value, activity: outcome };
    }
    return;
  }
  await loadLibrary(outcome.kind === "idle" ? outcome.feedback : noFeedback);
  if (outcome.kind === "completed")
    completed(
      outcome.describe(
        state.value.view === "loaded"
          ? state.value.overview.unmanagedSkills
          : []
      )
    );
  emit("changed");
}

async function openSkillLink(skill: LibrarySkill, link: SkillLink) {
  const shown = state.value;
  const feedback = shownFeedback.value;
  try {
    if (link === "Source") {
      await bridge.openSkillSource(skill.name);
    } else if (hasAvailableUpdate(skill)) {
      await bridge.openSkillChanges(skill.name, skill.update.commitSha);
    } else {
      return;
    }
    if (
      feedback.kind === "link-error" &&
      feedback.skillName === skill.name &&
      feedback.link === link &&
      shownFeedback.value === feedback
    ) {
      settle(noFeedback);
    }
  } catch (error) {
    // A failed browser launch must not interrupt an ongoing change or dialog.
    if (
      state.value !== shown ||
      shown.view !== "loaded" ||
      shown.activity.kind !== "idle"
    )
      return;
    settle({
      kind: "link-error",
      skillName: skill.name,
      link,
      message: `Loadout couldn't open the ${link}: ${messageOf(error)}`,
    });
  }
}

function updateSkills(skills: LibrarySkill[]) {
  if (working.value || checking.value) return;
  const requests = skills
    .filter(hasAvailableUpdate)
    .map(({ name, update }) => ({
      skillName: name,
      commitSha: update.commitSha,
    }));
  continueUpdate(requests);
}

function continueUpdate(requests: SkillUpdateRequest[]) {
  void runChange(
    async () => {
      // A copy may have changed since the Library screen was last refreshed.
      const skills = await bridge.listLibrarySkills();
      for (const request of requests) {
        const skill = skills.find(
          (candidate) => candidate.name === request.skillName
        );
        const target = skill?.activeTargets.find(
          (copy) =>
            copy.copy === "modified" && !request.modifiedCopies?.[copy.id]
        );
        if (target)
          return {
            kind: "choosing",
            choice: {
              kind: "update-modified-copy",
              skillName: request.skillName,
              target,
              requests,
            },
          };
      }
      try {
        await bridge.updateSkills(requests);
        const names = requests.map(({ skillName }) => skillName);
        completed(`Updated ${skillSummary(names)} in your Library.`);
      } finally {
        void refreshWait();
      }
      return idle;
    },
    (message) => `Loadout couldn't apply the update: ${message}`,
    "Updating Skills…"
  );
}

function decideModifiedCopy(decision: "skip" | "overwrite") {
  const choice = pendingChoice.value;
  if (choice?.kind !== "update-modified-copy") return;
  continueUpdate(
    choice.requests.map((request) =>
      request.skillName === choice.skillName
        ? {
            ...request,
            modifiedCopies: {
              ...request.modifiedCopies,
              [choice.target.id]: decision,
            },
          }
        : request
    )
  );
}

function describeChangeFailure(skill: LibrarySkill, target: Target) {
  return (message: string) =>
    `Loadout couldn't change ${skill.name} in ${target.name}: ${message}`;
}

// The change says when it needs a choice, so nothing can alter the files
// between a check and the change itself.
function changeSkillTarget(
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
        return {
          kind: "choosing",
          choice: { kind: "turn-off-modified-copy", skill, target },
        };
      if (outcome.kind === "unmanaged-skill")
        return {
          kind: "choosing",
          choice: { kind: "unmanaged-collision", skill, target },
        };
      if (!change.active && change.deleteModifiedCopy)
        completed(
          `Deleted the Modified copy and turned off ${skill.name} in ${target.name}.`
        );
      else if (outcome.copyWasMissing)
        completed(`Turned off ${skill.name} in ${target.name}.`);
      else
        announceSwitch(
          `${skill.name} ${change.active ? "active" : "inactive"} in ${target.name}.`
        );
      return idle;
    },
    describeChangeFailure(skill, target)
  );
}

function turnOnSkills(
  target: Target,
  skillNames: string[],
  overwriteUnmanagedSkills = false
) {
  void runChange(
    async () => {
      const outcome = await bridge.turnOnSkills({
        targetId: target.id,
        skillNames,
        overwriteUnmanagedSkills,
      });
      const replaceable = reportTurnedOnSkills(outcome, target, notify);
      if (!replaceable.length) return idle;
      // Show what was turned on while this question waits.
      try {
        const overview = await readOverview();
        if (state.value.view === "loaded")
          state.value = { ...state.value, overview };
      } catch {
        // Keep the last list. The refresh after the question tries again.
        background.request();
      }
      emit("changed");
      return {
        kind: "choosing",
        choice: { kind: "replace-skills", target, skillNames: replaceable },
      };
    },
    (message) => `Loadout couldn't turn on Skills in ${target.name}: ${message}`
  );
}

function restoreCopy(
  skill: LibrarySkill,
  target: Target,
  overwriteModifiedCopy: boolean
) {
  void runChange(
    async () => {
      await bridge.restoreTargetCopy({
        skillName: skill.name,
        targetId: target.id,
        overwriteModifiedCopy,
      });
      completed(
        overwriteModifiedCopy
          ? `Discarded local changes to ${skill.name} in ${target.name}.`
          : `Restored ${skill.name} in ${target.name}.`
      );
      return idle;
    },
    (message) =>
      `Loadout couldn't restore ${skill.name} in ${target.name}: ${message}`
  );
}

// A Modified folder can have lost its SKILL.md. Only the new scan can
// confirm that a copy we left in place is now an Unmanaged Skill.
function listedAsUnmanaged(
  skills: UnmanagedSkill[],
  name: string,
  target: TargetReference
) {
  return skills.some(
    (skill) => skill.name === name && skill.target.id === target.id
  );
}

function keepLocalCopy(skill: LibrarySkill, target: Target) {
  void runChange(
    async () => {
      await bridge.stopManagingTargetCopy({
        skillName: skill.name,
        targetId: target.id,
      });
      return {
        kind: "completed",
        describe: (unmanaged) =>
          listedAsUnmanaged(unmanaged, skill.name, target)
            ? `Kept the local copy of ${skill.name} in ${target.name} as an Unmanaged Skill.`
            : `Stopped managing ${skill.name} in ${target.name}. Local files were left in place.`,
      };
    },
    describeChangeFailure(skill, target)
  );
}

function namesWithCopy(
  skill: LibrarySkill,
  copy: ActiveTarget["copy"]
): string[] {
  return skill.activeTargets
    .filter((target) => target.copy === copy)
    .map((target) => target.name);
}

function describeModifiedCopiesLeftOnDisk(targetNames: string[]): string[] {
  if (targetNames.length === 0) {
    return [];
  }
  return [
    targetNames.length === 1
      ? `Its copy in ${targetNames[0]} has changes made outside Loadout, so Loadout will leave it on disk.`
      : `Its copies in ${conjunction.format(targetNames)} have changes made outside Loadout, so Loadout will leave them on disk.`,
  ];
}

function explainRemovalFromLibrary(skill: LibrarySkill): string {
  const removedFrom = namesWithCopy(skill, "synced");
  const keptIn = namesWithCopy(skill, "not-checked");
  const sentences = [
    removedFrom.length > 0
      ? `Loadout will delete ${skill.name} from your Library and remove its ${removedFrom.length === 1 ? "copy" : "copies"} from ${conjunction.format(removedFrom)}.`
      : `Loadout will delete ${skill.name} from your Library.`,
  ];
  if (skill.activeTargets.length === 0) {
    sentences.push("It isn't active in any AI tool.");
  }
  sentences.push(
    ...describeModifiedCopiesLeftOnDisk(namesWithCopy(skill, "modified"))
  );
  if (keptIn.length) {
    sentences.push(
      `Loadout isn't checking for copies in ${conjunction.format(keptIn)} and will leave any files there untouched.`
    );
  }
  return sentences.join(" ");
}

function confirmRemovalFromLibrary(skill: LibrarySkill) {
  askToChoose({
    kind: "remove-from-library",
    skill,
    explanation: explainRemovalFromLibrary(skill),
  });
}

function describeRemoval(
  name: string,
  kept: TargetReference[],
  unmanaged: UnmanagedSkill[]
) {
  const listed: string[] = [];
  const other: string[] = [];
  for (const target of kept) {
    if (listedAsUnmanaged(unmanaged, name, target)) listed.push(target.name);
    else other.push(target.name);
  }
  let message = `Removed ${name} from your Library.`;
  for (const targets of [listed, other]) {
    if (!targets.length) continue;
    const single = targets.length === 1;
    message += ` The Modified ${single ? "copy" : "copies"} in ${conjunction.format(targets)} ${single ? "remains" : "remain"} on disk`;
    if (targets === listed)
      message += single ? " as an Unmanaged Skill" : " as Unmanaged Skills";
    message += ".";
  }
  return message;
}

function removeFromLibrary(skill: LibrarySkill) {
  void runChange(
    async () => {
      const { keptModifiedCopies } = await bridge.removeSkillFromLibrary(
        skill.name
      );
      return {
        kind: "completed",
        describe: (unmanaged) =>
          describeRemoval(skill.name, keptModifiedCopies, unmanaged),
      };
    },
    (message) =>
      `Loadout couldn't remove ${skill.name} from your Library: ${message}`
  );
}

function toReference(skill: UnmanagedSkill) {
  return { targetId: skill.target.id, name: skill.name };
}

async function openUnmanagedSkillFolder(skill: UnmanagedSkill) {
  try {
    await bridge.openUnmanagedSkillFolder(toReference(skill));
  } catch (error) {
    settle({
      kind: "error",
      message: `Loadout couldn't open the ${skill.name} folder: ${messageOf(error)}`,
    });
  }
}

function removeUnmanagedSkill(skill: UnmanagedSkill) {
  void runChange(
    async () => {
      await bridge.removeUnmanagedSkill(toReference(skill));
      completed(
        `Removed the Unmanaged Skill ${skill.name} from ${skill.target.name}.`
      );
      return idle;
    },
    (message) =>
      `Loadout couldn't remove ${skill.name} from ${skill.target.name}: ${message}`
  );
}

function startAdding() {
  if (state.value.view !== "loaded" || state.value.activity.kind !== "idle") {
    return;
  }
  state.value = { view: "adding", overview: state.value.overview };
}

async function cancelAdding() {
  if (state.value.view !== "adding") {
    return;
  }
  void refreshWait();
  state.value = {
    view: "loaded",
    overview: state.value.overview,
    activity: { kind: "idle", feedback: noFeedback },
  };
  await nextTick();
  if (visible && document.activeElement === document.body)
    addButton.value?.focus();
}

async function install(batch: InstallBatch) {
  if (state.value.view !== "adding") return;
  const review = state.value.review;
  if (review && batch.preview === review.batch.preview) remove(review);
  managedList.value?.resetFilters();
  state.value = {
    view: "loaded",
    overview: state.value.overview,
    activity: { kind: "idle", feedback: noFeedback },
  };
  enqueue(batch);
  await nextTick();
  // Clear scroll left over from a long checklist before revealing the new row.
  const main = library.value?.closest("main");
  if (visible && main) main.scrollTop = 0;
  if (inspection.value) {
    // Set focus before the shell restores the pre-inspection control.
    if (visible && document.activeElement === document.body)
      focusScreenHeading(heading.value);
    showAllSkills();
    return;
  }
  if (visible && document.activeElement === document.body) {
    const row = Array.from(
      library.value?.querySelectorAll<HTMLElement>(".pending-skill") ?? []
    ).find((item) => item.dataset.skill === batch.skills[0]!.name);
    focusScreenHeading(row ?? heading.value);
  }
}

function reviewInstall(job: InstallJob) {
  if (
    state.value.view !== "loaded" ||
    state.value.activity.kind !== "idle" ||
    job.stage.kind !== "failed"
  )
    return;
  acknowledge(job);
  state.value = {
    view: "adding",
    overview: state.value.overview,
    review: job,
  };
}

async function onSkillsAdded(skills: LibrarySkill[]) {
  const names = skills.map((skill) => skill.name);
  const shown = state.value;
  function reconcileLater() {
    // A different action owns the current view. Fill the incoming rows from
    // the install result until it is safe to refresh Targets and other data.
    if ("overview" in state.value) {
      const overview = state.value.overview;
      const missing = skills.filter(
        (skill) =>
          !overview.skills.some((existing) => existing.name === skill.name)
      );
      if (missing.length)
        state.value = {
          ...state.value,
          overview: { ...overview, skills: [...overview.skills, ...missing] },
        };
    }
    background.request();
  }
  try {
    const overview = await readOverview();
    if (
      state.value === shown &&
      (shown.view === "adding" ||
        (shown.view === "loaded" && shown.activity.kind === "idle"))
    ) {
      state.value = { ...shown, overview };
    } else reconcileLater();
  } catch (error) {
    if (
      state.value === shown &&
      shown.view === "loaded" &&
      shown.activity.kind === "idle"
    ) {
      state.value = {
        view: "failed",
        message: "Loadout couldn't open your Library: " + messageOf(error),
      };
    } else reconcileLater();
  }
  completed(`Added ${skillSummary(names)} to your Library.`);
  void refreshWait();
  emit("changed");
}

onMounted(() => {
  window.addEventListener("focus", refresh);
  void loadLibrary();
});
onUnmounted(() => window.removeEventListener("focus", refresh));
</script>

<template>
  <div
    v-show="visible"
    ref="library"
    class="library-screen"
    :class="{ 'populated-library': populated }"
  >
    <AddSkillFlow
      v-if="state.view === 'adding'"
      :visible="visible"
      ref="addSkillFlow"
      :review="state.review"
      :reserved="reserved"
      :git-hub-access="gitHubAccess"
      @sign-in="emit('signIn')"
      @install="install"
      @cancel="cancelAdding"
      @show-targets="emit('showTargets')"
    />
    <template v-else>
      <header class="screen-header">
        <div>
          <h1 ref="heading">Library</h1>
          <p v-if="!populated && !gettingStarted" class="screen-intro">
            See which Skills are active in each AI tool.
          </p>
        </div>
        <div
          v-if="state.view === 'loading'"
          class="library-actions"
          aria-hidden="true"
        >
          <div class="skeleton-control" />
          <div class="skeleton-control" />
        </div>
        <div v-else-if="state.view === 'loaded'" class="library-actions">
          <div
            class="check-control"
            @mouseenter="waitDismissed = false"
            @focusin="waitDismissed = false"
          >
            <!-- Native disabled blurs the control on keyboard activation. -->
            <button
              type="button"
              class="secondary-button check-button"
              :class="{ 'check-countdown': wait.kind === 'waiting' }"
              :disabled="!state.overview.skills.length"
              :aria-disabled="working || checkUnavailable || undefined"
              :aria-describedby="
                wait.kind === 'waiting' && wait.github
                  ? 'github-wait'
                  : undefined
              "
              @click="checkForUpdates"
            >
              <OutlineIcon
                :name="wait.kind === 'waiting' ? 'clock' : 'refresh'"
                :class="{ spinning: showProgress }"
              />
              <span
                class="check-label"
                :data-label="checkLabel"
                :data-countdown="countdownLabel(3599)"
              >
                <span v-if="wait.kind === 'waiting'" aria-hidden="true">{{
                  wait.countdown
                }}</span>
                <span :class="{ 'visually-hidden': wait.kind === 'waiting' }">
                  {{
                    wait.kind === "waiting"
                      ? wait.announcement
                      : showProgress
                        ? "Checking…"
                        : checkLabel
                  }}
                </span>
              </span>
            </button>
            <span
              v-if="wait.kind === 'waiting' && wait.github"
              v-show="!waitDismissed"
              ref="waitTooltip"
              role="tooltip"
              id="github-wait"
            >
              {{
                wait.github.reason === "reserve"
                  ? reserveMessage
                  : "GitHub's rate limit is preventing more checks."
              }}
              {{ wait.announcement }}.
            </span>
          </div>
          <button
            v-if="availableUpdates.length"
            type="button"
            class="secondary-button"
            :aria-disabled="working || checking || undefined"
            @click="updateSkills(availableUpdates)"
          >
            <OutlineIcon name="update" />
            Update All
          </button>
          <button
            v-if="populated"
            ref="addButton"
            type="button"
            class="primary-button"
            :aria-disabled="working || undefined"
            @click="startAdding"
          >
            <OutlineIcon name="add" />
            Add Skill
          </button>
        </div>
      </header>
      <p v-if="errorMessage" role="alert" class="error-message">
        {{ errorMessage }}
      </p>
      <LoadingSkeleton
        v-if="state.view === 'loading'"
        shape="library"
        :visible="visible"
      />
      <template v-else-if="state.view === 'loaded'">
        <p v-if="workingActivity?.progress" class="progress-message">
          {{ workingActivity.progress }}
        </p>
        <div v-if="inspection">
          <button
            ref="showAll"
            type="button"
            class="secondary-button"
            @click="leaveInspection"
          >
            Show all Skills
          </button>
        </div>
      </template>
    </template>
    <section
      v-if="gettingStarted"
      class="library-start"
      aria-labelledby="library-start-heading"
    >
      <h2 id="library-start-heading">
        <OutlineIcon name="library" />
        Get started with Skills
      </h2>
      <div class="skill-destination">
        <div>
          <h3>Use Skills in an AI tool</h3>
          <p id="use-skills">
            Choose where Loadout should manage Skills from GitHub.
          </p>
        </div>
        <button
          type="button"
          class="primary-button"
          aria-describedby="use-skills"
          @click="emit('showTargets')"
        >
          Choose AI Tools
        </button>
      </div>
      <div class="skill-destination">
        <div>
          <h3>Save a Skill for later</h3>
          <p id="save-skill">
            Save a Skill from GitHub now and choose where to use it later.
          </p>
        </div>
        <button
          ref="addButton"
          type="button"
          class="secondary-button"
          aria-describedby="save-skill"
          @click="startAdding"
        >
          Add to Library
        </button>
      </div>
    </section>
    <section
      v-else-if="state.view === 'loaded' && !populated"
      class="library-empty"
      aria-labelledby="empty-library-heading"
    >
      <OutlineIcon name="library" />
      <h2 id="empty-library-heading">Your Library is empty</h2>
      <p>Add a Skill from GitHub and choose which AI tools get a copy.</p>
      <button
        ref="addButton"
        type="button"
        class="primary-button"
        :aria-disabled="working || undefined"
        @click="startAdding"
      >
        <OutlineIcon name="add" />
        Add your first Skill
      </button>
    </section>
    <!-- A failed reload hides the list until retry. Keep its filters and open rows. -->
    <KeepAlive v-else>
      <ManagedSkillList
        v-if="
          'overview' in state &&
          (state.overview.skills.length > 0 || pending.length)
        "
        :pending="pending"
        v-show="state.view === 'loaded'"
        ref="managedList"
        :visible="visible && state.view === 'loaded'"
        :skills="installedSkills"
        :busy="working"
        @review="reviewInstall"
        @dismiss="remove"
        @turn-on="turnOnSkills"
        :affected-skills="inspection"
        :enabled-targets="state.overview.enabledTargets"
        v-slot="{ skill, enabledTargets, expanded, setExpanded }"
      >
        <ManagedSkillRow
          :skill="skill"
          :expanded="expanded"
          @update:expanded="setExpanded"
          :checking="checking"
          :enabled-targets="enabledTargets"
          :busy="working"
          @toggle="
            (target, active) => changeSkillTarget(skill, target, { active })
          "
          @remove="confirmRemovalFromLibrary(skill)"
          @update="updateSkills([skill])"
          @view-source="openSkillLink(skill, 'Source')"
          @view-changes="openSkillLink(skill, 'comparison')"
          @discard-changes="
            (target) =>
              askToChoose({ kind: 'discard-modified-copy', skill, target })
          "
          @keep-local-copy="(target) => keepLocalCopy(skill, target)"
          @restore="(target) => restoreCopy(skill, target, false)"
        />
      </ManagedSkillList>
    </KeepAlive>
    <UnmanagedSkillList
      v-if="
        !inspection &&
        state.view === 'loaded' &&
        state.overview.unmanagedSkills.length > 0
      "
      :skills="state.overview.unmanagedSkills"
      :has-library-search="state.overview.skills.length > 0"
      :busy="working"
      @open="openUnmanagedSkillFolder"
      @remove="
        (skill) => askToChoose({ kind: 'remove-unmanaged-skill', skill })
      "
    />
    <UnmanagedCollisionDialog
      v-if="pendingChoice?.kind === 'unmanaged-collision'"
      :skill-name="pendingChoice.skill.name"
      :target-name="pendingChoice.target.name"
      @skip="settle(noFeedback)"
      @overwrite="
        changeSkillTarget(pendingChoice.skill, pendingChoice.target, {
          active: true,
          overwriteUnmanagedSkill: true,
        })
      "
    />
    <ReplaceSkillsDialog
      v-else-if="pendingChoice?.kind === 'replace-skills'"
      :target-name="pendingChoice.target.name"
      :skill-names="pendingChoice.skillNames"
      @replace="turnOnSkills(pendingChoice.target, $event, true)"
      @keep="settle(noFeedback)"
    />
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'update-modified-copy'"
      :title="`Overwrite ${pendingChoice.target.name}'s modified copy of ${pendingChoice.skillName}?`"
      confirm-label="Overwrite"
      alternative-label="Skip"
      @confirm="decideModifiedCopy('overwrite')"
      @alternative="decideModifiedCopy('skip')"
      @cancel="settle(noFeedback)"
    >
      <p>
        Overwriting permanently deletes local changes. Skip to keep this copy as
        it is and still update the Library. Cancel stops the entire update.
      </p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'turn-off-modified-copy'"
      :title="`${pendingChoice.target.name}'s copy of ${pendingChoice.skill.name} has changes made outside Loadout`"
      alternative-label="Keep local copy"
      confirm-label="Delete and turn off"
      @confirm="
        changeSkillTarget(pendingChoice.skill, pendingChoice.target, {
          active: false,
          deleteModifiedCopy: true,
        })
      "
      @alternative="keepLocalCopy(pendingChoice.skill, pendingChoice.target)"
      @cancel="settle(noFeedback)"
    >
      <p>
        Turning {{ pendingChoice.skill.name }} off in
        {{ pendingChoice.target.name }} deletes that copy, including those
        changes. Keep the local copy instead to stop managing it and leave its
        files as they are.
      </p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'discard-modified-copy'"
      :title="`Discard the changes to ${pendingChoice.target.name}'s copy of ${pendingChoice.skill.name}?`"
      confirm-label="Discard changes"
      @confirm="restoreCopy(pendingChoice.skill, pendingChoice.target, true)"
      @cancel="settle(noFeedback)"
    >
      <p>
        Loadout will replace it with the copy in your Library. This permanently
        deletes the changes made to it outside Loadout.
      </p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'remove-from-library'"
      :title="`Remove ${pendingChoice.skill.name} from your Library?`"
      confirm-label="Remove from Library"
      @confirm="removeFromLibrary(pendingChoice.skill)"
      @cancel="settle(noFeedback)"
    >
      <p>{{ pendingChoice.explanation }}</p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'remove-unmanaged-skill'"
      :title="`Remove ${pendingChoice.skill.name} from ${pendingChoice.skill.target.name}?`"
      confirm-label="Remove"
      @confirm="removeUnmanagedSkill(pendingChoice.skill)"
      @cancel="settle(noFeedback)"
    >
      <p>
        This permanently deletes
        <code>{{ pendingChoice.skill.folder }}</code> from your computer.
        Loadout didn't install this Skill, so it can't put it back.
      </p>
    </ConfirmationDialog>
  </div>
</template>
