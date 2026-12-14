<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from "vue";
import type { Target, TargetCleanup } from "../../../shared/loadout-bridge";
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

const bridge = useLoadoutBridge();
const targets = ref<Target[]>([]);
const loadState = ref<"loading" | "loaded" | "failed">("loading");
const noFeedback: Feedback = { kind: "none" };
const activity = shallowRef<Activity>({ kind: "idle", feedback: noFeedback });
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

const shownFeedback = computed(() =>
  activity.value.kind === "idle" ? activity.value.feedback : noFeedback
);
const working = computed(() => activity.value.kind === "working");
const pendingChoice = computed(() =>
  activity.value.kind === "choosing" ? activity.value.choice : undefined
);

const detectedTargets = computed(() =>
  targets.value.filter((target) => target.detected)
);
const otherTargets = computed(() =>
  targets.value.filter((target) => !target.detected)
);

onMounted(async () => {
  try {
    targets.value = await bridge.listTargets();
    loadState.value = "loaded";
  } catch (error) {
    loadState.value = "failed";
    settle({
      kind: "error",
      message: `loadout couldn't look for AI tools on this computer: ${messageOf(error)}`,
    });
  }
});

function settle(feedback: Feedback) {
  activity.value = { kind: "idle", feedback };
}

function askToChoose(choice: PendingChoice) {
  if (activity.value.kind !== "idle") return;
  activity.value = { kind: "choosing", choice };
}

function replaceTarget(updated: Target) {
  targets.value = targets.value.map((existing) =>
    existing.id === updated.id ? updated : existing
  );
}

// A failed change may have done part of its work, so show what is on disk now.
async function reloadTargets() {
  try {
    targets.value = await bridge.listTargets();
  } catch {
    // Keep showing the last list alongside the failure.
  }
}

async function runChange(
  change: () => Promise<Feedback>,
  describeFailure: (message: string) => string
) {
  if (activity.value.kind === "working") return;
  activity.value = { kind: "working" };
  try {
    settle(await change());
  } catch (error) {
    await reloadTargets();
    settle({ kind: "error", message: describeFailure(messageOf(error)) });
  }
}

function setTargetEnabled(target: Target, enabled: boolean) {
  void runChange(
    async () => {
      replaceTarget(await bridge.setTargetEnabled(target.id, enabled));
      return noFeedback;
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
  setTargetEnabled(target, enabled);
}

function countManagedSkills(count: number) {
  return `${count} Managed Skill${count === 1 ? "" : "s"}`;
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
      });
      replaceTarget(cleanup.target);
      return { kind: "cleaned-up", message: describeCleanup(cleanup) };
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
    <p v-if="shownFeedback.kind === 'error'" role="alert" class="error-message">
      {{ shownFeedback.message }}
    </p>
    <p
      v-else-if="shownFeedback.kind === 'cleaned-up'"
      role="status"
      class="progress-message"
    >
      {{ shownFeedback.message }}
    </p>
    <p v-if="loadState === 'loading'">Looking for AI tools on this computer…</p>
    <template v-else-if="loadState === 'loaded'">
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
        {{ pendingChoice.target.name }} holds
        {{ countManagedSkills(pendingChoice.target.managedSkillCount) }} from
        your Library. Keep its files to leave its Skills Folder exactly as it
        is. loadout won't touch that folder until you enable
        {{ pendingChoice.target.name }} again.
      </p>
      <p>
        Clean up to also delete the copies that still match your Library.
        Unmanaged Skills and copies with changes made outside loadout stay where
        they are, and every Skill stays in your Library.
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
        {{ pendingChoice.target.name }} holds
        {{ countManagedSkills(pendingChoice.target.managedSkillCount) }} from
        your Library. loadout will delete the copies that still match your
        Library. Unmanaged Skills and copies with changes made outside loadout
        stay where they are, every Skill stays in your Library, and
        {{ pendingChoice.target.name }} stays enabled.
      </p>
    </ConfirmationDialog>
  </div>
</template>
