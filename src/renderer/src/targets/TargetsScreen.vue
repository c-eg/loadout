<script setup lang="ts">
import { computed, onMounted, shallowRef } from "vue";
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

onMounted(async () => {
  try {
    state.value = {
      view: "loaded",
      targets: await bridge.listTargets(),
      activity: { kind: "idle", feedback: noFeedback },
    };
  } catch (error) {
    state.value = {
      view: "failed",
      message: `loadout couldn't look for AI tools on this computer: ${messageOf(error)}`,
    };
  }
});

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
  try {
    setActivity(await change());
  } catch (error) {
    await reloadTargets();
    settle({ kind: "error", message: describeFailure(messageOf(error)) });
  }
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
      `loadout couldn't save your choice for ${target.name}: ${message}`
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
  return `${lead} the copies that still match what loadout placed there. Unmanaged Skills and copies with changes made outside loadout stay where they are, ${tail ? `every Skill stays in your Library, and ${tail}` : "and every Skill stays in your Library."}`;
}

function describeRemoval({ target, removedSkills }: TargetCleanup) {
  const removed = countManagedSkills(removedSkills.length);
  if (target.enabled) {
    return removedSkills.length > 0
      ? `loadout removed ${removed} from ${target.name}.`
      : `loadout didn't remove any Managed Skills from ${target.name}.`;
  }
  return removedSkills.length > 0
    ? `loadout disabled ${target.name} and removed ${removed} from it.`
    : `loadout disabled ${target.name} without removing any Managed Skills.`;
}

function describeCleanup(cleanup: TargetCleanup) {
  const { keptModifiedCopies } = cleanup;
  const sentences = [describeRemoval(cleanup)];
  if (keptModifiedCopies.length === 1) {
    sentences.push(
      `Its copy of ${keptModifiedCopies[0]} has changes made outside loadout, so loadout left it in place.`
    );
  } else if (keptModifiedCopies.length > 1) {
    sentences.push(
      `Its copies of ${conjunction.format(keptModifiedCopies)} have changes made outside loadout, so loadout left them in place.`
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
        ? `loadout couldn't disable ${target.name}: ${message}`
        : `loadout couldn't remove the Managed Skills from ${target.name}: ${message}`
  );
}
</script>

<template>
  <div class="targets-screen">
    <header>
      <h1>Targets</h1>
      <p class="targets-intro">
        Choose which detected AI tools are enabled to receive Skills from
        loadout.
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
        its Skills Folder exactly as it is. loadout won't touch that folder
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
            "loadout will delete",
            `${pendingChoice.target.name} stays enabled.`
          )
        }}
      </p>
    </ConfirmationDialog>
  </div>
</template>
