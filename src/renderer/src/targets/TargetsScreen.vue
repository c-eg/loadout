<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import type {
  SetTargetEnabledOptions,
  Target,
  TargetCleanup,
} from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useAnnouncement } from "../announcements";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";
import { useDialogFocusRestoration } from "../dialogs/restore-dialog-focus";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useBackgroundRefresh } from "../background-refresh";
import { handOffLostFocus } from "../focus-handoff";
import { useLoadoutBridge } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import { useToasts } from "../toasts";
import { formatManagedSkillCount } from "./format-managed-skill-count";
import TargetGroup from "./TargetGroup.vue";

type Feedback = { kind: "none" } | { kind: "error"; message: string };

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

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{
  // The Library may show what this change touched.
  changed: [];
}>();

const bridge = useLoadoutBridge();
const { notify } = useToasts();
const announceTarget = useAnnouncement();
const state = shallowRef<TargetsScreenState>({ view: "loading" });
const heading = useTemplateRef("heading");
const targetsScreen = useTemplateRef("targetsScreen");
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
  visible &&
  state.value.view === "loaded" &&
  state.value.activity.kind === "choosing"
    ? state.value.activity.choice
    : undefined
);
function focusHeading() {
  if (!pendingChoice.value) focusScreenHeading(heading.value);
}

useDialogFocusRestoration(
  () => (state.value.view === "loaded" ? state.value.activity.kind : "idle"),
  focusHeading
);

const shownTargets = computed(() =>
  state.value.view === "loaded" ? state.value.targets : []
);
watch(shownTargets, () =>
  handOffLostFocus(targetsScreen.value, () => {
    if (visible) focusHeading();
  })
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

const background = useBackgroundRefresh(
  () =>
    state.value.view === "loaded" && state.value.activity.kind === "idle"
      ? state.value
      : undefined,
  () => bridge.listTargets(),
  (shown, targets) => {
    state.value = { ...shown, targets };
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
  background.request();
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
defineExpose({ needsAttention, refresh, revisit, focusHeading });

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
      announceTarget(
        `${updated.name} ${updated.enabled ? "enabled" : "disabled"}.`
      );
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

function describeHeldSkills(target: Target) {
  return `${target.name} holds ${formatManagedSkillCount(target.managedSkillCount)} from your Library.`;
}

function describeCleanupScope(lead: string, tail = "") {
  return `${lead} the copies that still match what Loadout placed there. Unmanaged Skills and copies with changes made outside Loadout stay where they are, ${tail ? `every Skill stays in your Library, and ${tail}` : "and every Skill stays in your Library."}`;
}

function describeRemoval({ target, removedSkills }: TargetCleanup) {
  const removed = formatManagedSkillCount(removedSkills.length);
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
  } else if (keptModifiedCopies.length === 2) {
    sentences.push(
      `Its copies of ${conjunction.format(keptModifiedCopies)} have changes made outside Loadout, so Loadout left them in place.`
    );
  } else if (keptModifiedCopies.length > 2) {
    sentences.push(
      `It left ${keptModifiedCopies.length} Modified copies in place.`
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
      notify({
        id: `cleanup:${target.id}`,
        kind: cleanup.keptModifiedCopies.length ? "info" : "success",
        message: describeCleanup(cleanup),
      });
      return { kind: "idle", feedback: noFeedback };
    },
    (message) =>
      disableTarget
        ? `Loadout couldn't disable ${target.name}: ${message}`
        : `Loadout couldn't remove the Managed Skills from ${target.name}: ${message}`
  );
}
</script>

<template>
  <div v-show="visible" ref="targetsScreen" class="targets-screen">
    <header>
      <h1 ref="heading">Targets</h1>
      <p class="targets-intro">
        Choose which detected AI tools are enabled to receive Skills from
        Loadout.
      </p>
    </header>
    <p v-if="errorMessage" role="alert" class="error-message">
      {{ errorMessage }}
    </p>
    <LoadingSkeleton
      v-if="state.view === 'loading'"
      shape="targets"
      :visible="visible"
    />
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
      :title="`Remove all Managed Skills from ${pendingChoice.target.name}?`"
      confirm-label="Remove all Managed Skills"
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
