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
import { sameRevision } from "../../../shared/source-location";
import type {
  ActiveTarget,
  CompletedUpdateCheck,
  LibrarySkill,
  SkillTargetChange,
  SkillUpdateRequest,
  Target,
  UnmanagedSkill,
  UpdateCheckInterruption,
  UpdateCheckResult,
} from "../../../shared/loadout-bridge";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";
import { useDialogFocusRestoration } from "../dialogs/restore-dialog-focus";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useBackgroundRefresh } from "../background-refresh";
import { useLoadoutBridge } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import { useToasts } from "../toasts";
import AddSkillFlow from "./AddSkillFlow.vue";
import ManagedSkillList from "./ManagedSkillList.vue";
import ManagedSkillRow from "./ManagedSkillRow.vue";
import { hasAvailableUpdate, hasDrift } from "./skill-status";
import UnmanagedCollisionDialog from "./UnmanagedCollisionDialog.vue";
import UnmanagedSkillList from "./UnmanagedSkillList.vue";
import { countdownLabel, useUpdateCheckWait } from "./update-check-wait";

interface LibraryOverview {
  skills: LibrarySkill[];
  enabledTargets: Target[];
  unmanagedSkills: UnmanagedSkill[];
}

type Feedback =
  { kind: "none" } | { kind: "error" | "scheduled-error"; message: string };

interface CheckFailure {
  kind: "error";
  message: string;
  interruption: Promise<UpdateCheckInterruption | undefined>;
}

type UpdateCheck =
  | { kind: "idle" }
  | { kind: "checking"; showProgress: boolean }
  | {
      kind: "finished";
      manual: true;
      manualApplied: number;
      result: UpdateCheckResult | CheckFailure;
    }
  | {
      kind: "finished";
      manual: false;
      result: CompletedUpdateCheck | CheckFailure;
    };

type PendingChoice =
  | {
      kind: "update-modified-copy";
      skillName: string;
      target: ActiveTarget;
      requests: SkillUpdateRequest[];
    }
  | { kind: "unmanaged-collision"; skill: LibrarySkill; target: Target }
  | { kind: "turn-off-modified-copy"; skill: LibrarySkill; target: Target }
  | { kind: "discard-modified-copy"; skill: LibrarySkill; target: Target }
  | { kind: "remove-from-library"; skill: LibrarySkill; explanation: string }
  | { kind: "remove-unmanaged-skill"; skill: UnmanagedSkill };

type Activity =
  | { kind: "idle"; feedback: Feedback }
  | { kind: "working"; progress?: string }
  | { kind: "choosing"; choice: PendingChoice };

type ChangeOutcome = Exclude<Activity, { kind: "working" }>;

type LibraryScreenState =
  | { view: "loading" }
  | { view: "loaded"; overview: LibraryOverview; activity: Activity }
  | { view: "adding"; overview: LibraryOverview }
  | { view: "failed"; message: string };

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{
  // Another screen may show what this change touched.
  changed: [];
  inspectionChanged: [active: boolean];
  showTargets: [];
  signIn: [];
}>();

const bridge = useLoadoutBridge();
const { notify, dismiss, getToast } = useToasts();
const checkToastId = "skill-update-check";
const checkLabel = "Check for Updates";
const { wait, refreshWait, afterCheck, tick } = useUpdateCheckWait();
const state = shallowRef<LibraryScreenState>({ view: "loading" });
const heading = useTemplateRef("heading");
const addSkillFlow = useTemplateRef("addSkillFlow");
const managedList = useTemplateRef("managedList");
let restoreFailure: "startup" | ReturnType<typeof getToast> = "startup";
const updateCheck = shallowRef<UpdateCheck>({ kind: "idle" });
const checking = computed(() => updateCheck.value.kind !== "idle");
const checkUnavailable = computed(
  () => checking.value || wait.value.kind !== "ready"
);
const showProgress = computed(
  () => updateCheck.value.kind === "checking" && updateCheck.value.showProgress
);
let progressTimer: number | undefined;
onUnmounted(() => window.clearTimeout(progressTimer));
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });
const noFeedback: Feedback = { kind: "none" };
const idle: ChangeOutcome = { kind: "idle", feedback: noFeedback };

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
  if (skills.some(hasAvailableUpdate)) notes.push("Updates available");
  if (skills.some((skill) => hasDrift(skill)))
    notes.push("Target copies need attention");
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
const working = computed(
  () => state.value.view === "loaded" && state.value.activity.kind === "working"
);
const pendingChoice = computed(() =>
  visible &&
  state.value.view === "loaded" &&
  state.value.activity.kind === "choosing"
    ? state.value.activity.choice
    : undefined
);
useDialogFocusRestoration(
  () => (state.value.view === "loaded" ? state.value.activity.kind : "idle"),
  () => focusScreenHeading(heading.value)
);

async function readOverview(): Promise<LibraryOverview> {
  const [skills, targets, unmanagedSkills] = await Promise.all([
    bridge.listLibrarySkills(),
    bridge.listTargets(),
    bridge.listUnmanagedSkills(),
  ]);
  return {
    skills,
    enabledTargets: targets.filter((target) => target.enabled),
    unmanagedSkills,
  };
}

const background = useBackgroundRefresh(
  () =>
    updateCheck.value.kind !== "finished" &&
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

async function restoreCheckFeedback() {
  const interruption = await refreshWait();
  if (!interruption?.manual || !restoreFailure) return;
  // A later read can recover a missing Retry action, but dismissal is final.
  if (restoreFailure === "startup" || restoreFailure === getToast(checkToastId))
    showInterruption(interruption);
  restoreFailure = undefined;
}

function refresh() {
  tick();
  void restoreCheckFeedback();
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
defineExpose({ attentionNote, refresh, revisit, focusFilters, refreshWait });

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
  await loadLibrary(outcome.feedback);
  emit("changed");
}

function coverage(checked: number, total: number) {
  return `Checked ${checked} of ${total} ${total === 1 ? "Skill" : "Skills"}.`;
}

let visibleFailure:
  | {
      toast: ReturnType<typeof getToast>;
      interruption: UpdateCheckInterruption;
    }
  | undefined;

// Account changes and deadline expiry can change the action on an existing
// notification. Never restore a dismissed notification or announce each tick.
watch(
  [
    () => wait.value.kind === "waiting" && wait.value.retryAt,
    () => wait.value.kind === "waiting" && wait.value.github?.anonymous,
    () => wait.value.kind === "waiting" && wait.value.github?.reason,
  ],
  () => {
    if (
      visibleFailure &&
      !checking.value &&
      visibleFailure.toast === getToast(checkToastId) &&
      wait.value.kind !== "pending"
    )
      showInterruption(visibleFailure.interruption);
  }
);

const reserveMessage =
  "Loadout paused this check to reserve five GitHub requests for other operations.";

function showInterruption(interruption: UpdateCheckInterruption) {
  const { checked, total, reason, retryAt } = interruption;
  const waiting = wait.value.kind === "waiting" ? wait.value : undefined;
  const github =
    (reason !== "network" && reason !== "failed") || waiting?.github;
  const explanation =
    reason === "failed"
      ? "Loadout couldn't finish checking for updates."
      : reason === "oversized"
        ? `This Library needs more than one GitHub allowance window. ${reserveMessage}`
        : reason === "reserve"
          ? reserveMessage
          : github
            ? "GitHub's rate limit interrupted this check."
            : "GitHub couldn't be reached. Check your internet connection.";
  const time = new Date(waiting?.retryAt ?? retryAt).toLocaleTimeString();
  const recovery = !waiting
    ? "You can retry now."
    : `You can retry at ${time}.`;
  notify({
    id: checkToastId,
    kind: "error",
    message: [
      explanation,
      coverage(checked, total),
      ...outcomeMessages(interruption),
      recovery,
    ].join(" "),
    secondaryAction: interruption.unavailable
      ? {
          label: "View affected Skills",
          dismissOnRun: false,
          disabled: () =>
            state.value.view !== "loaded" ||
            state.value.activity.kind !== "idle",
          run: () =>
            inspect(
              interruption.skills.filter(
                (skill) => skill.unavailableReason !== undefined
              )
            ),
        }
      : undefined,
    action: waiting?.github?.anonymous
      ? {
          label: "Sign in with GitHub",
          dismissOnRun: false,
          run: () => emit("signIn"),
        }
      : {
          label: "Retry",
          dismissOnRun: false,
          disabled: () =>
            checkUnavailable.value ||
            state.value.view !== "loaded" ||
            state.value.activity.kind !== "idle" ||
            !state.value.overview.skills.length,
          run: checkForUpdates,
        },
  });
  visibleFailure = { toast: getToast(checkToastId), interruption };
}

async function checkForUpdates() {
  if (checkUnavailable.value || state.value.view !== "loaded") return;
  restoreFailure = undefined;
  updateCheck.value = { kind: "checking", showProgress: false };
  progressTimer = window.setTimeout(() => {
    updateCheck.value = { kind: "checking", showProgress: true };
  }, 200);
  try {
    const result = await bridge.checkForUpdates();
    updateCheck.value = {
      kind: "finished",
      manual: true,
      manualApplied: result.kind === "completed" ? result.applied : 0,
      result,
    };
    afterCheck();
  } catch (error) {
    updateCheck.value = {
      kind: "finished",
      manual: true,
      manualApplied: 0,
      result: {
        kind: "error",
        interruption: afterCheck(),
        message: `Loadout couldn't check for updates: ${messageOf(error)}`,
      },
    };
  } finally {
    window.clearTimeout(progressTimer);
  }
}

const unsubscribe = bridge.onScheduledCheck((event) => {
  // The latest check can resolve earlier failures or pending updates, but
  // cannot undo changes already made by the manual check behind a dialog.
  restoreFailure = undefined;
  const pending = updateCheck.value;
  if (pending.kind === "checking") return;
  const interruption = afterCheck();
  const result: CompletedUpdateCheck | CheckFailure =
    event.kind === "error"
      ? {
          kind: "error",
          interruption,
          message: `Automatic update check failed: ${event.message}`,
        }
      : event;
  updateCheck.value =
    pending.kind === "finished" &&
    pending.manual &&
    pending.result.kind !== "skipped"
      ? { ...pending, result }
      : { kind: "finished", manual: false, result };
});
onUnmounted(unsubscribe);

function sourceUnavailable(skill: LibrarySkill) {
  return skill.update?.kind === "unavailable";
}

function appliedMessage(count: number) {
  return `${count} ${count === 1 ? "Skill" : "Skills"} updated automatically.`;
}

function matchingSkills(
  skills: LibrarySkill[],
  snapshot: CompletedUpdateCheck["skills"]
) {
  // A user can remove, replace or update a Skill before closing a dialog.
  // Keep automatic changes, but only advertise updates and failures that remain.
  const sources = new Map(snapshot.map(({ name, source }) => [name, source]));
  return skills.filter(({ name, source }) => {
    const previous = sources.get(name);
    return previous && sameRevision(previous, source);
  });
}

function remainingFailures(
  skills: LibrarySkill[],
  failed: CompletedUpdateCheck["skills"]
) {
  return matchingSkills(skills, failed).filter(sourceUnavailable);
}

const inspection = shallowRef<LibrarySkill[]>();
const showAll = useTemplateRef("showAll");

async function inspect(failed: CompletedUpdateCheck["skills"]) {
  if (state.value.view !== "loaded") return;
  const affected = remainingFailures(state.value.overview.skills, failed);
  if (!affected.length) return;
  inspection.value = affected;
  managedList.value?.expandAffected(affected);
  emit("inspectionChanged", true);
  await nextTick();
  showAll.value?.focus({ preventScroll: true });
}

function showAllSkills() {
  inspection.value = undefined;
  emit("inspectionChanged", false);
}

let warning:
  | { result: CompletedUpdateCheck; affected: LibrarySkill[]; applied: number }
  | undefined;
watch(
  () =>
    state.value.view === "loaded" ? state.value.overview.skills : undefined,
  (skills) => {
    // Only a new warning action can add failures to an open inspection.
    if (skills && inspection.value) {
      const remaining = remainingFailures(skills, inspection.value);
      if (remaining.length) inspection.value = remaining;
      else showAllSkills();
    }
    // A dismissed, acted-on or replaced warning must never reappear on refresh.
    const toast = getToast(checkToastId);
    if (skills && visibleFailure && visibleFailure.toast === toast) {
      const snapshot = visibleFailure.interruption.skills;
      if (
        skills.length !== snapshot.length ||
        matchingSkills(skills, snapshot).length !== skills.length
      ) {
        // A removal, replacement or manual Update can change coverage even
        // while the deadline stays the same. Ignore superseded reads.
        void refreshWait().then((current) => {
          if (current && toast === getToast(checkToastId) && !checking.value)
            showInterruption(current);
        });
      }
    }
    if (!warning || toast?.kind !== "warning") {
      warning = undefined;
      return;
    }
    if (!skills) {
      if (toast.action) notify({ ...toast, action: undefined });
      return;
    }
    const affected = remainingFailures(skills, warning.affected);
    if (!affected.length) {
      dismiss(checkToastId);
      warning = undefined;
    } else if (!toast.action || affected.length !== warning.affected.length) {
      showCheckResult(skills, warning.result, warning.applied, affected);
    }
  }
);

function outcomeMessages({
  applied,
  available,
  unavailable,
}: Pick<CompletedUpdateCheck, "applied" | "available" | "unavailable">) {
  const messages = [];
  if (applied) messages.push(appliedMessage(applied));
  if (available)
    messages.push(
      `${available} ${available === 1 ? "update" : "updates"} available.`
    );
  if (unavailable)
    messages.push(
      `${unavailable} ${unavailable === 1 ? "Source" : "Sources"} unavailable.`
    );
  return messages;
}

function showCheckResult(
  skills: LibrarySkill[],
  result: CompletedUpdateCheck,
  applied = result.applied,
  affected = remainingFailures(
    skills,
    result.skills.filter((skill) => skill.unavailableReason !== undefined)
  )
) {
  const id = checkToastId;
  const { checked } = result;
  const current = matchingSkills(skills, result.skills);
  const available = Math.min(
    result.available,
    current.filter(hasAvailableUpdate).length
  );
  const unavailable = affected.length;
  const messages = [];
  if (unavailable) messages.push(coverage(checked, result.skills.length));
  messages.push(...outcomeMessages({ applied, available, unavailable }));
  if (messages.length) {
    notify({
      id,
      kind: unavailable ? "warning" : available ? "info" : "success",
      message: messages.join(" "),
      action: unavailable
        ? { label: "View affected Skills", run: () => inspect(affected) }
        : undefined,
    });
    if (unavailable) warning = { result, affected, applied };
    return;
  }

  if (
    !skills.length ||
    checked !== result.skills.length ||
    current.length !== skills.length ||
    result.available ||
    skills.some((skill) => skill.update)
  ) {
    // A Skill may have been added or replaced while this check was running.
    notify({ id, kind: "info", message: "Update check finished." });
  } else {
    notify({
      id,
      kind: "success",
      message: result.resumed
        ? "No updates found across all batches."
        : "All Skills are up to date.",
    });
  }
}

// Never interrupt a local change or a confirmation dialog when a check finishes.
watchEffect(async (onCleanup) => {
  const check = updateCheck.value;
  const shown = state.value;
  if (
    check.kind !== "finished" ||
    shown.view !== "loaded" ||
    shown.activity.kind !== "idle"
  )
    return;
  // A local change invalidates this snapshot. Read again when idle.
  let stale = false;
  onCleanup(() => {
    stale = true;
  });
  try {
    const { result, manual } = check;
    const [overview, interruption] = await Promise.all([
      readOverview(),
      result.kind === "error" ? result.interruption : undefined,
    ]);
    if (stale) return;
    state.value = { ...shown, overview };
    if (
      result.kind !== "skipped" &&
      shown.activity.feedback.kind === "scheduled-error"
    )
      settle(noFeedback);
    if (result.kind === "error") {
      if (interruption) {
        // A later scheduled interruption replaces the pending status, but
        // changes made by the joined check still need to be reported.
        showInterruption(
          manual && check.manualApplied
            ? {
                ...interruption,
                applied: check.manualApplied + interruption.applied,
              }
            : interruption
        );
      } else if (!manual) {
        dismiss(checkToastId, "error");
        settle({ kind: "scheduled-error", message: result.message });
      } else {
        const message = check.manualApplied
          ? `${appliedMessage(check.manualApplied)} ${result.message}`
          : result.message;
        notify({ id: checkToastId, kind: "error", message });
        restoreFailure = getToast(checkToastId);
      }
    } else if (result.kind === "completed") {
      if (manual)
        showCheckResult(
          overview.skills,
          result,
          check.manualApplied || result.applied
        );
      else if (!overview.skills.some(sourceUnavailable)) dismiss(checkToastId);
      else if (getToast(checkToastId)?.kind === "warning")
        showCheckResult(overview.skills, result);
      else dismiss(checkToastId, "error");
    }
  } catch (error) {
    if (stale) return;
    const message = `Loadout couldn't refresh your Library: ${messageOf(error)}`;
    if (check.manual) {
      notify({ id: checkToastId, kind: "error", message });
      if (check.result.kind === "error")
        restoreFailure = getToast(checkToastId);
    } else settle({ kind: "scheduled-error", message });
  }
  updateCheck.value = { kind: "idle" };
});

async function openSkillLink(
  skill: LibrarySkill,
  link: "Source" | "comparison"
) {
  const shown = state.value;
  try {
    if (link === "Source") {
      await bridge.openSkillSource(skill.name);
    } else if (hasAvailableUpdate(skill)) {
      await bridge.openSkillChanges(skill.name, skill.update.commitSha);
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
      kind: "error",
      message: `Loadout couldn't open the ${link}: ${messageOf(error)}`,
    });
  }
}

function updateSkills(skills: LibrarySkill[]) {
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

async function applySkillTargetChange(
  change: SkillTargetChange
): Promise<ChangeOutcome> {
  await bridge.setSkillActiveInTarget(change);
  return idle;
}

function describeChangeFailure(skill: LibrarySkill, target: Target) {
  return (message: string) =>
    `Loadout couldn't change ${skill.name} in ${target.name}: ${message}`;
}

function onToggle(skill: LibrarySkill, target: Target, active: boolean) {
  const reference = { skillName: skill.name, targetId: target.id };
  void runChange(
    async () => {
      if (!active) {
        if ((await bridge.checkTargetCopy(reference)) === "modified") {
          return {
            kind: "choosing",
            choice: { kind: "turn-off-modified-copy", skill, target },
          };
        }
        return applySkillTargetChange({ ...reference, active });
      }
      const collisions = await bridge.findUnmanagedCollisions(
        [skill.name],
        [target.id]
      );
      if (collisions.length > 0) {
        return {
          kind: "choosing",
          choice: { kind: "unmanaged-collision", skill, target },
        };
      }
      return applySkillTargetChange({ ...reference, active });
    },
    describeChangeFailure(skill, target)
  );
}

function overwriteUnmanagedSkill(skill: LibrarySkill, target: Target) {
  void runChange(
    () =>
      applySkillTargetChange({
        skillName: skill.name,
        targetId: target.id,
        active: true,
        overwriteUnmanagedSkill: true,
      }),
    describeChangeFailure(skill, target)
  );
}

function deleteModifiedCopy(skill: LibrarySkill, target: Target) {
  void runChange(
    () =>
      applySkillTargetChange({
        skillName: skill.name,
        targetId: target.id,
        active: false,
        deleteModifiedCopy: true,
      }),
    describeChangeFailure(skill, target)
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
      return idle;
    },
    (message) =>
      `Loadout couldn't restore ${skill.name} in ${target.name}: ${message}`
  );
}

function keepLocalCopy(skill: LibrarySkill, target: Target) {
  void runChange(
    async () => {
      await bridge.stopManagingTargetCopy({
        skillName: skill.name,
        targetId: target.id,
      });
      return idle;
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
    sentences.push("It isn't active in any Target.");
  }
  sentences.push(
    ...describeModifiedCopiesLeftOnDisk(namesWithCopy(skill, "modified"))
  );
  if (keptIn.length === 1) {
    sentences.push(
      `Its copy in ${keptIn[0]} stays on disk because ${keptIn[0]} isn't enabled.`
    );
  } else if (keptIn.length > 1) {
    sentences.push(
      `Its copies in ${conjunction.format(keptIn)} stay on disk because those Targets aren't enabled.`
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

function removeFromLibrary(skill: LibrarySkill) {
  void runChange(
    async () => {
      await bridge.removeSkillFromLibrary(skill.name);
      return idle;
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
      return idle;
    },
    (message) =>
      `Loadout couldn't remove ${skill.name} from ${skill.target.name}: ${message}`
  );
}

function startAdding() {
  if (state.value.view !== "loaded") {
    return;
  }
  state.value = { view: "adding", overview: state.value.overview };
}

function cancelAdding() {
  if (state.value.view !== "adding") {
    return;
  }
  void refreshWait();
  state.value = {
    view: "loaded",
    overview: state.value.overview,
    activity: { kind: "idle", feedback: noFeedback },
  };
}

async function onSkillsAdded() {
  void refreshWait();
  // Reveal newly installed Skills even if they don't match the previous filters.
  managedList.value?.resetFilters();
  await loadLibrary();
  if (inspection.value) showAllSkills();
  emit("changed");
}

onMounted(() => {
  window.addEventListener("focus", refresh);
  void restoreCheckFeedback();
  void loadLibrary();
});
onUnmounted(() => window.removeEventListener("focus", refresh));
</script>

<template>
  <div v-show="visible" class="library-screen">
    <AddSkillFlow
      v-if="state.view === 'adding'"
      :visible="visible"
      ref="addSkillFlow"
      @added="onSkillsAdded"
      @cancel="cancelAdding"
    />
    <template v-else>
      <header class="screen-header">
        <div>
          <h1 ref="heading">Library</h1>
          <p class="screen-intro">
            Skills Loadout manages for you, and the Targets each one is active
            in.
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
          <div class="check-control">
            <!-- Native disabled blurs the control on keyboard activation. -->
            <button
              type="button"
              class="secondary-button check-button"
              :disabled="working || !state.overview.skills.length"
              :aria-disabled="checkUnavailable || undefined"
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
                <span
                  :class="{ 'visually-hidden': wait.kind === 'waiting' }"
                  aria-live="polite"
                >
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
            :disabled="working || checking"
            @click="updateSkills(availableUpdates)"
          >
            <OutlineIcon name="update" />
            Update All
          </button>
          <button
            v-if="state.overview.skills.length"
            type="button"
            class="primary-button"
            :disabled="working"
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
      <LoadingSkeleton v-if="state.view === 'loading'" shape="library"
        >Opening your Library…</LoadingSkeleton
      >
      <template v-else-if="state.view === 'loaded'">
        <p
          v-if="state.activity.kind === 'working' && state.activity.progress"
          role="status"
          class="progress-message"
        >
          {{ state.activity.progress }}
        </p>
        <div v-if="inspection">
          <button
            ref="showAll"
            type="button"
            class="secondary-button"
            @click="showAllSkills"
          >
            Show all Skills
          </button>
        </div>
      </template>
    </template>
    <section
      v-if="state.view === 'loaded' && state.overview.skills.length === 0"
      class="library-empty"
      aria-labelledby="empty-library-heading"
    >
      <OutlineIcon name="library" />
      <h2 id="empty-library-heading">Your Library is empty</h2>
      <p>Add a Skill from GitHub and choose which AI tools can use it.</p>
      <button
        type="button"
        class="primary-button"
        :disabled="working"
        @click="startAdding"
      >
        <OutlineIcon name="add" />
        Add your first Skill
      </button>
      <p v-if="!state.overview.enabledTargets.length">
        <button type="button" @click="emit('showTargets')">
          Enable a Target
        </button>
        to use Skills in your AI tools.
      </p>
    </section>
    <!-- A failed reload hides the list until retry. Keep its filters and open rows. -->
    <KeepAlive v-else>
      <ManagedSkillList
        v-if="'overview' in state && state.overview.skills.length > 0"
        v-show="state.view === 'loaded'"
        ref="managedList"
        :busy="working"
        :skills="state.overview.skills"
        :affected-skills="inspection"
        :enabled-targets="state.overview.enabledTargets"
        v-slot="{ skill, shown, enabledTargets, expanded, setExpanded }"
      >
        <ManagedSkillRow
          v-show="shown"
          :skill="skill"
          :expanded="expanded"
          @update:expanded="setExpanded(skill.name, $event)"
          :checking="checking"
          :enabled-targets="enabledTargets"
          :busy="working"
          @toggle="(target, active) => onToggle(skill, target, active)"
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
        overwriteUnmanagedSkill(pendingChoice.skill, pendingChoice.target)
      "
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
      alternative-label="Keep local copy (stop managing)"
      confirm-label="Delete and turn off"
      @confirm="deleteModifiedCopy(pendingChoice.skill, pendingChoice.target)"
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
