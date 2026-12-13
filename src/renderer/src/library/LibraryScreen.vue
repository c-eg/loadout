<script setup lang="ts">
import { computed, onMounted, shallowRef } from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  LibrarySkill,
  Target,
  UnmanagedSkill,
} from "../../../shared/loadout-bridge";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";
import { useLoadoutBridge } from "../loadout-bridge";
import AddSkillFlow from "./AddSkillFlow.vue";
import ManagedSkillRow from "./ManagedSkillRow.vue";
import UnmanagedCollisionDialog from "./UnmanagedCollisionDialog.vue";
import UnmanagedSkillList from "./UnmanagedSkillList.vue";

interface LibraryOverview {
  skills: LibrarySkill[];
  enabledTargets: Target[];
  unmanagedSkills: UnmanagedSkill[];
}

type Feedback =
  | { kind: "none" }
  | { kind: "status"; message: string }
  | { kind: "error"; message: string };

type PendingChoice =
  | { kind: "unmanaged-collision"; skill: LibrarySkill; target: Target }
  | { kind: "remove-from-library"; skill: LibrarySkill; explanation: string }
  | { kind: "remove-unmanaged-skill"; skill: UnmanagedSkill };

type Activity =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "choosing"; choice: PendingChoice };

type LibraryScreenState =
  | { view: "loading" }
  | {
      view: "loaded";
      overview: LibraryOverview;
      feedback: Feedback;
      activity: Activity;
    }
  | { view: "adding"; overview: LibraryOverview }
  | { view: "failed"; message: string };

const bridge = useLoadoutBridge();
const state = shallowRef<LibraryScreenState>({ view: "loading" });
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });
const noFeedback: Feedback = { kind: "none" };
const idle: Activity = { kind: "idle" };

const statusMessage = computed(() =>
  state.value.view === "loaded" && state.value.feedback.kind === "status"
    ? state.value.feedback.message
    : ""
);
const errorMessage = computed(() => {
  if (state.value.view === "failed") {
    return state.value.message;
  }
  return state.value.view === "loaded" && state.value.feedback.kind === "error"
    ? state.value.feedback.message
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

async function loadLibrary(feedback = noFeedback) {
  try {
    const [skills, targets, unmanagedSkills] = await Promise.all([
      bridge.listLibrarySkills(),
      bridge.listTargets(),
      bridge.listUnmanagedSkills(),
    ]);
    state.value = {
      view: "loaded",
      overview: {
        skills,
        enabledTargets: targets.filter((target) => target.enabled),
        unmanagedSkills,
      },
      feedback,
      activity: idle,
    };
  } catch (error) {
    state.value = {
      view: "failed",
      message: `loadout couldn't open your Library: ${messageOf(error)}`,
    };
  }
}

function settle(feedback: Feedback) {
  if (state.value.view !== "loaded") {
    return;
  }
  state.value = { ...state.value, feedback, activity: idle };
}

function askToChoose(choice: PendingChoice) {
  if (state.value.view !== "loaded" || state.value.activity.kind !== "idle") {
    return;
  }
  state.value = {
    ...state.value,
    feedback: noFeedback,
    activity: { kind: "choosing", choice },
  };
}

async function runChange(
  change: () => Promise<string>,
  describeFailure: (message: string) => string
) {
  if (
    state.value.view !== "loaded" ||
    state.value.activity.kind === "working"
  ) {
    return;
  }
  state.value = {
    ...state.value,
    feedback: noFeedback,
    activity: { kind: "working" },
  };
  let feedback: Feedback;
  try {
    feedback = { kind: "status", message: await change() };
  } catch (error) {
    feedback = { kind: "error", message: describeFailure(messageOf(error)) };
  }
  await loadLibrary(feedback);
}

function describeAddedSkill(skill: LibrarySkill): string {
  const targetNames = skill.activeTargets.map((target) => target.name);
  return targetNames.length > 0
    ? `${skill.name} was installed in ${conjunction.format(targetNames)}.`
    : `${skill.name} was added to your Library.`;
}

function hasUnmanagedSkillNamed(name: string, target: Target): boolean {
  return (
    state.value.view === "loaded" &&
    state.value.overview.unmanagedSkills.some(
      (skill) => skill.name === name && skill.target.id === target.id
    )
  );
}

function setSkillActive(
  skill: LibrarySkill,
  target: Target,
  active: boolean,
  overwriteUnmanagedSkill = false
) {
  void runChange(
    async () => {
      await bridge.setSkillActiveInTarget(
        active
          ? {
              skillName: skill.name,
              targetId: target.id,
              active,
              overwriteUnmanagedSkill,
            }
          : { skillName: skill.name, targetId: target.id, active }
      );
      return active
        ? `${skill.name} is now active in ${target.name}.`
        : `${skill.name} is no longer active in ${target.name}.`;
    },
    (message) =>
      `loadout couldn't change ${skill.name} in ${target.name}: ${message}`
  );
}

function onToggle(skill: LibrarySkill, target: Target, active: boolean) {
  if (active && hasUnmanagedSkillNamed(skill.name, target)) {
    askToChoose({ kind: "unmanaged-collision", skill, target });
    return;
  }
  setSkillActive(skill, target, active);
}

function skipTarget(skill: LibrarySkill, target: Target) {
  settle({
    kind: "status",
    message: `Skipped ${target.name}. Its Unmanaged Skill ${skill.name} was left as it is.`,
  });
}

function explainRemovalFromLibrary(skill: LibrarySkill): string {
  if (state.value.view !== "loaded") {
    return "";
  }
  const enabledTargetIds = new Set(
    state.value.overview.enabledTargets.map((target) => target.id)
  );
  const copyTargetNames = skill.activeTargets
    .filter((target) => enabledTargetIds.has(target.id))
    .map((target) => target.name);
  if (copyTargetNames.length > 0) {
    const copies = copyTargetNames.length === 1 ? "copy" : "copies";
    return `loadout will delete ${skill.name} from your Library and remove its ${copies} from ${conjunction.format(copyTargetNames)}.`;
  }
  return skill.activeTargets.length === 0
    ? `loadout will delete ${skill.name} from your Library. It isn't active in any Target.`
    : `loadout will delete ${skill.name} from your Library.`;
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
      return `${skill.name} was removed from your Library.`;
    },
    (message) =>
      `loadout couldn't remove ${skill.name} from your Library: ${message}`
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
      message: `loadout couldn't open the ${skill.name} folder: ${messageOf(error)}`,
    });
  }
}

function removeUnmanagedSkill(skill: UnmanagedSkill) {
  void runChange(
    async () => {
      await bridge.removeUnmanagedSkill(toReference(skill));
      return `${skill.name} was removed from ${skill.target.name}.`;
    },
    (message) =>
      `loadout couldn't remove ${skill.name} from ${skill.target.name}: ${message}`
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
    feedback: noFeedback,
    activity: idle,
  };
}

async function onSkillAdded(skill: LibrarySkill) {
  await loadLibrary({ kind: "status", message: describeAddedSkill(skill) });
}

onMounted(() => void loadLibrary());
</script>

<template>
  <div class="library-screen">
    <AddSkillFlow
      v-if="state.view === 'adding'"
      @added="onSkillAdded"
      @cancel="cancelAdding"
    />
    <template v-else>
      <header class="screen-header">
        <div>
          <h1>Library</h1>
          <p class="screen-intro">
            Skills loadout manages for you, and the Targets each one is active
            in.
          </p>
        </div>
        <button
          v-if="state.view === 'loaded'"
          type="button"
          class="primary-button"
          :disabled="working"
          @click="startAdding"
        >
          Add Skill
        </button>
      </header>
      <p v-if="errorMessage" role="alert" class="error-message">
        {{ errorMessage }}
      </p>
      <p v-if="state.view === 'loading'">Opening your Library…</p>
      <template v-else-if="state.view === 'loaded'">
        <p v-if="state.overview.skills.length === 0" class="library-empty">
          Your Library is empty. Add a Skill from GitHub to get started.
        </p>
        <ul v-else class="skill-list" aria-label="Skills">
          <ManagedSkillRow
            v-for="skill in state.overview.skills"
            :key="skill.name"
            :skill="skill"
            :enabled-targets="state.overview.enabledTargets"
            :busy="working"
            @toggle="(target, active) => onToggle(skill, target, active)"
            @remove="confirmRemovalFromLibrary(skill)"
          />
        </ul>
        <UnmanagedSkillList
          v-if="state.overview.unmanagedSkills.length > 0"
          :skills="state.overview.unmanagedSkills"
          :busy="working"
          @open="openUnmanagedSkillFolder"
          @remove="
            (skill) => askToChoose({ kind: 'remove-unmanaged-skill', skill })
          "
        />
      </template>
    </template>
    <p role="status" class="status-message">{{ statusMessage }}</p>
    <UnmanagedCollisionDialog
      v-if="pendingChoice?.kind === 'unmanaged-collision'"
      :skill-name="pendingChoice.skill.name"
      :target-name="pendingChoice.target.name"
      @skip="skipTarget(pendingChoice.skill, pendingChoice.target)"
      @overwrite="
        setSkillActive(pendingChoice.skill, pendingChoice.target, true, true)
      "
    />
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'remove-from-library'"
      :title="`Remove ${pendingChoice.skill.name} from your Library?`"
      confirm-label="Remove from Library"
      destructive
      @confirm="removeFromLibrary(pendingChoice.skill)"
      @cancel="settle(noFeedback)"
    >
      <p>{{ pendingChoice.explanation }}</p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'remove-unmanaged-skill'"
      :title="`Remove ${pendingChoice.skill.name} from ${pendingChoice.skill.target.name}?`"
      confirm-label="Remove"
      destructive
      @confirm="removeUnmanagedSkill(pendingChoice.skill)"
      @cancel="settle(noFeedback)"
    >
      <p>
        This permanently deletes {{ pendingChoice.skill.folder }} from your
        computer. loadout didn't install this Skill, so it can't put it back.
      </p>
    </ConfirmationDialog>
  </div>
</template>
