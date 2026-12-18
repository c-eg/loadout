<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  shallowRef,
  useTemplateRef,
  watchEffect,
} from "vue";
import { messageOf } from "../../../shared/error-message";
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
import { useUpdateCheckWait } from "./update-check-wait";

interface LibraryOverview {
  skills: LibrarySkill[];
  enabledTargets: Target[];
  unmanagedSkills: UnmanagedSkill[];
}

type Feedback =
  { kind: "none" } | { kind: "error" | "scheduled-error"; message: string };

type UpdateCheck =
  | { kind: "idle" }
  | { kind: "checking"; showProgress: boolean }
  | {
      kind: "finished";
      manual: boolean;
      result:
        | UpdateCheckResult
        | {
            kind: "error";
            message: string;
            interruption: Promise<UpdateCheckInterruption | undefined>;
          };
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
  showTargets: [];
}>();

const bridge = useLoadoutBridge();
const { notify, dismiss } = useToasts();
const checkToastId = "skill-update-check";
const checkLabel = "Check for Updates";
const { countdown, announcement, refreshWait, tick } = useUpdateCheckWait();
const state = shallowRef<LibraryScreenState>({ view: "loading" });
const heading = useTemplateRef("heading");
const addSkillFlow = useTemplateRef("addSkillFlow");
const managedList = useTemplateRef("managedList");
const updateCheck = shallowRef<UpdateCheck>({ kind: "idle" });
const checking = computed(() => updateCheck.value.kind !== "idle");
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
defineExpose({ attentionNote, refresh, revisit });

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

function showInterruption({
  checked,
  total,
  retryAt,
}: UpdateCheckInterruption) {
  const time = new Date(retryAt).toLocaleTimeString();
  notify({
    id: checkToastId,
    kind: "error",
    message: `GitHub couldn't be reached. Check your internet connection. ${coverage(checked, total)} You can retry at ${time}.`,
    action: {
      label: "Retry",
      dismissOnRun: false,
      disabled: () =>
        checking.value ||
        !!countdown.value ||
        state.value.view !== "loaded" ||
        state.value.activity.kind !== "idle" ||
        !state.value.overview.skills.length,
      run: checkForUpdates,
    },
  });
}

async function checkForUpdates() {
  if (checking.value || countdown.value || state.value.view !== "loaded")
    return;
  updateCheck.value = { kind: "checking", showProgress: false };
  progressTimer = window.setTimeout(() => {
    updateCheck.value = { kind: "checking", showProgress: true };
  }, 200);
  try {
    const result = await bridge.checkForUpdates();
    updateCheck.value = { kind: "finished", manual: true, result };
    void refreshWait();
  } catch (error) {
    updateCheck.value = {
      kind: "finished",
      manual: true,
      result: {
        kind: "error",
        interruption: refreshWait(),
        message: `Loadout couldn't check for updates: ${messageOf(error)}`,
      },
    };
  } finally {
    window.clearTimeout(progressTimer);
  }
}

const unsubscribe = bridge.onScheduledCheck((result) => {
  // A confirmation can span several retries. Report only the latest outcome
  // when the dialog closes, preserving the manual caller's notification.
  const pending = updateCheck.value;
  if (pending.kind === "checking") return;
  const interruption = refreshWait();
  updateCheck.value = {
    kind: "finished",
    manual:
      pending.kind === "finished" &&
      pending.manual &&
      pending.result.kind !== "skipped",
    result:
      result.kind === "error"
        ? {
            kind: "error",
            interruption,
            message: `Automatic update check failed: ${result.message}`,
          }
        : result,
  };
});
onUnmounted(unsubscribe);

function sourceUnavailable(skill: LibrarySkill) {
  return skill.update?.kind === "unavailable";
}

function showCheckResult(skills: LibrarySkill[], result: CompletedUpdateCheck) {
  const id = checkToastId;
  const { checked, applied } = result;
  // A user can remove, replace or update a Skill before closing a dialog.
  // Keep automatic changes, but only advertise updates and failures that remain.
  const sources = new Map(
    result.skills.map(({ name, source }) => [name, source])
  );
  const current = skills.filter(({ name, source }) => {
    const previous = sources.get(name);
    return (
      previous?.repository === source.repository &&
      previous.path === source.path &&
      previous.branch === source.branch &&
      previous.commitSha === source.commitSha
    );
  });
  const available = Math.min(
    result.available,
    current.filter(hasAvailableUpdate).length
  );
  const unavailable = Math.min(
    result.unavailable,
    current.filter(sourceUnavailable).length
  );
  const messages = [];
  if (unavailable) messages.push(coverage(checked, result.skills.length));
  if (applied)
    messages.push(
      `${applied} ${applied === 1 ? "Skill" : "Skills"} updated automatically.`
    );
  if (available)
    messages.push(
      `${available} ${available === 1 ? "update" : "updates"} available.`
    );
  if (unavailable)
    messages.push(
      `${unavailable} ${unavailable === 1 ? "Source" : "Sources"} unavailable.`
    );
  if (messages.length) {
    notify({
      id,
      kind: unavailable ? "warning" : available ? "info" : "success",
      message: messages.join(" "),
    });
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
    notify({ id, kind: "success", message: "All Skills are up to date." });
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
    if (result.kind === "error" && !manual && !interruption) {
      dismiss(checkToastId, "error");
      settle({ kind: "scheduled-error", message: result.message });
    } else if (result.kind !== "skipped") {
      if (interruption) showInterruption(interruption);
      else if (result.kind === "error")
        notify({ id: checkToastId, kind: "error", message: result.message });
      else if (manual) showCheckResult(overview.skills, result);
      else dismiss(checkToastId, result.unavailable ? "error" : undefined);
      if (shown.activity.feedback.kind === "scheduled-error")
        settle(noFeedback);
    }
  } catch (error) {
    if (stale) return;
    const message = `Loadout couldn't refresh your Library: ${messageOf(error)}`;
    if (check.manual) notify({ id: checkToastId, kind: "error", message });
    else settle({ kind: "scheduled-error", message });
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
      await bridge.updateSkills(requests);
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
  state.value = {
    view: "loaded",
    overview: state.value.overview,
    activity: { kind: "idle", feedback: noFeedback },
  };
}

async function onSkillsAdded() {
  // Reveal newly installed Skills even if they don't match the previous filters.
  managedList.value?.resetFilters();
  await loadLibrary();
  emit("changed");
}

onMounted(() => {
  window.addEventListener("focus", refresh);
  void refreshWait().then((interruption) => {
    if (interruption?.manual) showInterruption(interruption);
  });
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
          <!-- Native disabled blurs the control on keyboard activation. -->
          <button
            type="button"
            class="secondary-button"
            :disabled="working || !state.overview.skills.length"
            :aria-disabled="checking || !!countdown || undefined"
            @click="checkForUpdates"
          >
            <OutlineIcon
              :name="countdown ? 'clock' : 'refresh'"
              :class="{ spinning: showProgress }"
            />
            <span class="check-label" :data-label="checkLabel">
              <span v-if="countdown" aria-hidden="true">{{ countdown }}</span>
              <span
                :class="{ 'visually-hidden': countdown }"
                aria-live="polite"
              >
                {{ announcement ?? (showProgress ? "Checking…" : checkLabel) }}
              </span>
            </span>
          </button>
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
        :enabled-targets="state.overview.enabledTargets"
        v-slot="{ skill, enabledTargets, expanded, setExpanded }"
      >
        <ManagedSkillRow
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
        state.view === 'loaded' && state.overview.unmanagedSkills.length > 0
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
