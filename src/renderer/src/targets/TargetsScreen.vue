<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, watch } from "vue";
import type {
  SetTargetEnabledOptions,
  Target,
  TargetCleanup,
} from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";
import { useLoadoutBridge } from "../loadout-bridge";
import TargetGroup from "./TargetGroup.vue";

type Feedback =
  | { kind: "none" }
  | { kind: "cleaned-up"; message: string }
  | { kind: "error"; message: string };

type PendingChoice =
  | { kind: "disable"; target: Target }
  | { kind: "remove-managed-skills"; target: Target };

type Activity =
  | { kind: "idle"; feedback: Feedback }
  | { kind: "working" }
  | { kind: "choosing"; choice: PendingChoice };

type TargetsScreenState =
  | { view: "loading" }
  | { view: "loaded"; targets: Target[]; activity: Activity }
  | { view: "failed"; message: string };

const emit = defineEmits<{
  // The Library may show what this change touched.
  changed: [];
}>();

const bridge = useLoadoutBridge();
const state = shallowRef<TargetsScreenState>({ view: "loading" });
const noFeedback: Feedback = { kind: "none" };
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

const shownFeedback = computed(() =>
  state.value.view === "loaded" && state.value.activity.kind === "idle"
    ? state.value.activity.feedback
    : noFeedback
);
const errorMessage = computed(() => {
  if (state.value.view === "failed") return state.value.message;
  return shownFeedback.value.kind === "error"
    ? shownFeedback.value.message
    : "";
});
const working = computed(
  () => state.value.view === "loaded" && state.value.activity.kind === "working"
);
const pendingChoice = computed(() =>
  state.value.view === "loaded" && state.value.activity.kind === "choosing"
    ? state.value.activity.choice
    : undefined
);

const shownTargets = computed(() =>
  state.value.view === "loaded" ? state.value.targets : []
);
const detectedTargets = computed(() =>
  shownTargets.value.filter((target) => target.detected)
);
const otherTargets = computed(() =>
  shownTargets.value.filter((target) => !target.detected)
);
const needsAttention = computed(() =>
  shownTargets.value.some((target) => target.pause)
);

async function readTargets(): Promise<TargetsScreenState> {
  try {
    return {
      view: "loaded",
      targets: await bridge.listTargets(),
      activity: { kind: "idle", feedback: noFeedback },
    };
  } catch (error) {
    return {
      view: "failed",
      message: `Loadout couldn't look for AI tools on this computer: ${messageOf(error)}`,
    };
  }
}

// Skills Folders can start or stop clashing while Loadout is open, and the
// Library can change which Managed Skills Targets hold. A look asked for while
// the user is busy waits until Targets is idle, and looks never overlap, so an
// older read can't replace a newer one.
let lookAgain = false;
let looking = false;

async function lookAgainWhenIdle() {
  if (looking) return;
  looking = true;
  try {
    while (lookAgain) {
      const shown = state.value;
      if (shown.view !== "loaded" || shown.activity.kind !== "idle") return;
      lookAgain = false;
      let targets: Target[];
      try {
        targets = await bridge.listTargets();
      } catch {
        continue;
      }
      const current = state.value;
      if (current.view === "loaded" && current.activity === shown.activity) {
        state.value = { ...current, targets };
      } else {
        lookAgain = true;
      }
    }
  } finally {
    looking = false;
  }
}

watch(
  () => state.value.view === "loaded" && state.value.activity.kind === "idle",
  (isIdle) => {
    if (isIdle) void lookAgainWhenIdle();
  }
);

// Loading again at once, so another request can't start a second retry that
// lands after the user has moved on.
async function retryLoading() {
  state.value = { view: "loading" };
  state.value = await readTargets();
}

// The window regained focus, or the Library changed what Targets hold.
function refresh() {
  if (state.value.view === "failed") {
    void retryLoading();
    return;
  }
  lookAgain = true;
  void lookAgainWhenIdle();
}

// Shown again. Only Targets that couldn't be found need another read.
function revisit() {
  if (state.value.view === "failed") void retryLoading();
}

onMounted(async () => {
  window.addEventListener("focus", refresh);
  state.value = await readTargets();
});
onUnmounted(() => window.removeEventListener("focus", refresh));
defineExpose({ needsAttention, refresh, revisit });

function setActivity(activity: Activity) {
  if (state.value.view !== "loaded") return;
  state.value = { ...state.value, activity };
}

function settle(feedback: Feedback) {
  setActivity({ kind: "idle", feedback });
}

function askToChoose(choice: PendingChoice) {
  if (pendingChoice.value || working.value) return;
  setActivity({ kind: "choosing", choice });
}

function showTargets(targets: Target[]) {
  if (state.value.view !== "loaded") return;
  state.value = { ...state.value, targets };
}

function replaceTarget(updated: Target) {
  showTargets(
    shownTargets.value.map((existing) =>
      existing.id === updated.id ? updated : existing
    )
  );
}

// A failed change may have done part of its work, so show what is on disk now.
async function reloadTargets() {
  try {
    showTargets(await bridge.listTargets());
  } catch {
    // Keep showing the last list alongside the failure.
  }
}

async function runChange(
  change: () => Promise<Activity>,
  describeFailure: (message: string) => string
) {
  if (state.value.view !== "loaded" || working.value) return;
  setActivity({ kind: "working" });
  let outcome: Activity;
  try {
    outcome = await change();
  } catch (error) {
    await reloadTargets();
    outcome = {
      kind: "idle",
      feedback: { kind: "error", message: describeFailure(messageOf(error)) },
    };
  }
  setActivity(outcome);
  if (outcome.kind !== "choosing") emit("changed");
}

function setTargetEnabled(
  target: Target,
  enabled: boolean,
  options?: SetTargetEnabledOptions
) {
  void runChange(
    async () => {
      const updated = await bridge.setTargetEnabled(
        target.id,
        enabled,
        options
      );
      replaceTarget(updated);
      if (!enabled && options?.onlyIfEmpty && updated.enabled) {
        return {
          kind: "choosing",
          choice: { kind: "disable", target: updated },
        };
      }
      return { kind: "idle", feedback: noFeedback };
    },
    (message) =>
      `Loadout couldn't save your choice for ${target.name}: ${message}`
  );
}

function onToggle(target: Target, enabled: boolean) {
  if (!enabled && target.managedSkillCount > 0) {
    askToChoose({ kind: "disable", target });
    return;
  }
  setTargetEnabled(
    target,
    enabled,
    enabled ? undefined : { onlyIfEmpty: true }
  );
}

function countManagedSkills(count: number) {
  return `${count} Managed Skill${count === 1 ? "" : "s"}`;
}

function describeHeldSkills(target: Target) {
  return `${target.name} holds ${countManagedSkills(target.managedSkillCount)} from your Library.`;
}

function describeCleanupScope(lead: string, tail = "") {
  return `${lead} the copies that still match what Loadout placed there. Unmanaged Skills and copies with changes made outside Loadout stay where they are, ${tail ? `every Skill stays in your Library, and ${tail}` : "and every Skill stays in your Library."}`;
}

function describeRemoval({ target, removedSkills }: TargetCleanup) {
  const removed = countManagedSkills(removedSkills.length);
  if (target.enabled) {
    return removedSkills.length > 0
      ? `Loadout removed ${removed} from ${target.name}.`
      : `Loadout didn't remove any Managed Skills from ${target.name}.`;
  }
  return removedSkills.length > 0
    ? `Loadout disabled ${target.name} and removed ${removed} from it.`
    : `Loadout disabled ${target.name} without removing any Managed Skills.`;
}

function describeCleanup(cleanup: TargetCleanup) {
  const { keptModifiedCopies } = cleanup;
  const sentences = [describeRemoval(cleanup)];
  if (keptModifiedCopies.length === 1) {
    sentences.push(
      `Its copy of ${keptModifiedCopies[0]} has changes made outside Loadout, so Loadout left it in place.`
    );
  } else if (keptModifiedCopies.length > 1) {
    sentences.push(
      `Its copies of ${conjunction.format(keptModifiedCopies)} have changes made outside Loadout, so Loadout left them in place.`
    );
  }
  return sentences.join(" ");
}

function removeManagedSkills(target: Target, disableTarget: boolean) {
  void runChange(
    async () => {
      const cleanup = await bridge.removeManagedSkillsFromTarget({
        targetId: target.id,
        disableTarget,
        expectedManagedSkillCount: target.managedSkillCount,
      });
      replaceTarget(cleanup.target);
      return {
        kind: "idle",
        feedback: { kind: "cleaned-up", message: describeCleanup(cleanup) },
      };
    },
    (message) =>
      disableTarget
        ? `Loadout couldn't disable ${target.name}: ${message}`
        : `Loadout couldn't remove the Managed Skills from ${target.name}: ${message}`
  );
}
</script>

<template>
  <div class="targets-screen">
    <header>
      <h1>Targets</h1>
      <p class="targets-intro">
        Choose which detected AI tools are enabled to receive Skills from
        Loadout.
      </p>
    </header>
    <p v-if="errorMessage" role="alert" class="error-message">
      {{ errorMessage }}
    </p>
    <p
      v-else-if="shownFeedback.kind === 'cleaned-up'"
      role="status"
      class="progress-message"
    >
      {{ shownFeedback.message }}
    </p>
    <p v-if="state.view === 'loading'">
      Looking for AI tools on this computer…
    </p>
    <template v-else-if="state.view === 'loaded'">
      <TargetGroup
        title="Detected on this computer"
        :targets="detectedTargets"
        variant="detected"
        empty-message="No supported AI tools were found on this computer."
        :busy="working"
        @toggle="onToggle"
        @remove-managed-skills="
          (target) => askToChoose({ kind: 'remove-managed-skills', target })
        "
      />
      <TargetGroup
        title="Other supported AI tools"
        :targets="otherTargets"
        variant="undetected"
      />
    </template>
    <ConfirmationDialog
      v-if="pendingChoice?.kind === 'disable'"
      :title="`Disable ${pendingChoice.target.name}?`"
      alternative-label="Disable Target (keep files)"
      confirm-label="Disable Target & clean up managed skills"
      default-choice="alternative"
      @alternative="setTargetEnabled(pendingChoice.target, false)"
      @confirm="removeManagedSkills(pendingChoice.target, true)"
      @cancel="settle(noFeedback)"
    >
      <p>
        {{ describeHeldSkills(pendingChoice.target) }} Keep its files to leave
        its Skills Folder exactly as it is. Loadout won't touch that folder
        until you enable {{ pendingChoice.target.name }} again.
      </p>
      <p>
        {{ describeCleanupScope("Clean up to also delete") }}
      </p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'remove-managed-skills'"
      :title="`Remove all managed skills from ${pendingChoice.target.name}?`"
      confirm-label="Remove all managed skills"
      @confirm="removeManagedSkills(pendingChoice.target, false)"
      @cancel="settle(noFeedback)"
    >
      <p>
        {{ describeHeldSkills(pendingChoice.target) }}
        {{
          describeCleanupScope(
            "Loadout will delete",
            `${pendingChoice.target.name} stays enabled.`
          )
        }}
      </p>
    </ConfirmationDialog>
  </div>
</template>
