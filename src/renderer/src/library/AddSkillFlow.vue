<script setup lang="ts">
import { computed, ref, shallowRef, useId } from "vue";
import type {
  BuiltInTargetId,
  LibrarySkill,
  SkillPreview,
  Target,
} from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useLoadoutBridge } from "../loadout-bridge";
import SkillPreviewDetails from "./SkillPreviewDetails.vue";
import UnmanagedCollisionDialog from "./UnmanagedCollisionDialog.vue";

type AddSkillState =
  | { step: "entering-source"; problem?: string }
  | { step: "fetching" }
  | {
      step: "previewing";
      preview: SkillPreview;
      enabledTargets: Target[];
      problem?: string;
    }
  | {
      step: "choosing";
      preview: SkillPreview;
      enabledTargets: Target[];
      collisions: [Target, ...Target[]];
      overwriteUnmanagedSkillIn: BuiltInTargetId[];
    }
  | { step: "installing"; preview: SkillPreview; enabledTargets: Target[] };

const emit = defineEmits<{
  added: [skill: LibrarySkill];
  cancel: [];
}>();

const bridge = useLoadoutBridge();
const sourceInput = ref("");
const selectedTargetIds = ref<BuiltInTargetId[]>([]);
const state = shallowRef<AddSkillState>({ step: "entering-source" });
const sourceInputId = useId();

const busy = computed(
  () =>
    state.value.step === "fetching" ||
    state.value.step === "choosing" ||
    state.value.step === "installing"
);
const problem = computed(() =>
  state.value.step === "entering-source" || state.value.step === "previewing"
    ? state.value.problem
    : undefined
);
const installLabel = computed(() =>
  selectedTargetIds.value.length > 0 ? "Install Skill" : "Add to Library"
);

async function findSkill() {
  if (busy.value || sourceInput.value.trim() === "") {
    return;
  }
  state.value = { step: "fetching" };
  try {
    const [preview, targets] = await Promise.all([
      bridge.previewSkill(sourceInput.value),
      bridge.listTargets(),
    ]);
    const enabledTargets = targets.filter((target) => target.enabled);
    selectedTargetIds.value = enabledTargets.map((target) => target.id);
    state.value = { step: "previewing", preview, enabledTargets };
  } catch (error) {
    state.value = {
      step: "entering-source",
      problem: `loadout couldn't fetch that Skill: ${messageOf(error)}`,
    };
  }
}

async function findUnmanagedCollisions(
  preview: SkillPreview,
  enabledTargets: Target[]
): Promise<Target[]> {
  const unmanagedSkills = await bridge.listUnmanagedSkills();
  return enabledTargets.filter(
    (target) =>
      selectedTargetIds.value.includes(target.id) &&
      unmanagedSkills.some(
        (skill) => skill.name === preview.name && skill.target.id === target.id
      )
  );
}

function showInstallProblem(
  preview: SkillPreview,
  enabledTargets: Target[],
  error: unknown
) {
  state.value = {
    step: "previewing",
    preview,
    enabledTargets,
    problem: `loadout couldn't install ${preview.name}: ${messageOf(error)}`,
  };
}

async function installSelected(
  preview: SkillPreview,
  enabledTargets: Target[],
  overwriteUnmanagedSkillIn: BuiltInTargetId[]
) {
  state.value = { step: "installing", preview, enabledTargets };
  try {
    emit(
      "added",
      await bridge.installSkill({
        source: preview.source,
        targetIds: [...selectedTargetIds.value],
        overwriteUnmanagedSkillIn,
      })
    );
  } catch (error) {
    showInstallProblem(preview, enabledTargets, error);
  }
}

async function install() {
  if (state.value.step !== "previewing") {
    return;
  }
  const { preview, enabledTargets } = state.value;
  state.value = { step: "installing", preview, enabledTargets };
  let collisions: Target[];
  try {
    collisions = await findUnmanagedCollisions(preview, enabledTargets);
  } catch (error) {
    showInstallProblem(preview, enabledTargets, error);
    return;
  }
  const [firstCollision, ...otherCollisions] = collisions;
  if (firstCollision) {
    state.value = {
      step: "choosing",
      preview,
      enabledTargets,
      collisions: [firstCollision, ...otherCollisions],
      overwriteUnmanagedSkillIn: [],
    };
    return;
  }
  await installSelected(preview, enabledTargets, []);
}

async function resolveCollision(overwrite: boolean) {
  if (state.value.step !== "choosing") {
    return;
  }
  const { preview, enabledTargets, collisions, overwriteUnmanagedSkillIn } =
    state.value;
  const [current, next, ...rest] = collisions;
  const overwriteIn = overwrite
    ? [...overwriteUnmanagedSkillIn, current.id]
    : overwriteUnmanagedSkillIn;
  if (!overwrite) {
    selectedTargetIds.value = selectedTargetIds.value.filter(
      (targetId) => targetId !== current.id
    );
  }
  if (next) {
    state.value = {
      ...state.value,
      collisions: [next, ...rest],
      overwriteUnmanagedSkillIn: overwriteIn,
    };
    return;
  }
  await installSelected(preview, enabledTargets, overwriteIn);
}
</script>

<template>
  <div class="add-skill">
    <header class="screen-header">
      <div>
        <h1>Add Skill</h1>
        <p class="screen-intro">
          Paste a link to a public GitHub repository that holds a Skill.
        </p>
      </div>
      <button
        type="button"
        class="secondary-button"
        :disabled="busy"
        @click="emit('cancel')"
      >
        Cancel
      </button>
    </header>
    <form class="source-form" @submit.prevent="findSkill">
      <label :for="sourceInputId" class="field-label">GitHub repository</label>
      <div class="source-field">
        <input
          :id="sourceInputId"
          v-model="sourceInput"
          class="text-input"
          type="text"
          placeholder="https://github.com/owner/repo or owner/repo"
          autocomplete="off"
          spellcheck="false"
          :disabled="busy"
        />
        <button
          type="submit"
          class="secondary-button"
          :disabled="busy || sourceInput.trim() === ''"
        >
          Find Skill
        </button>
      </div>
    </form>
    <p v-if="problem" role="alert" class="error-message">{{ problem }}</p>
    <p v-if="state.step === 'fetching'" class="progress-message">
      Fetching the Skill…
    </p>
    <template v-if="'preview' in state">
      <SkillPreviewDetails :preview="state.preview" />
      <fieldset
        v-if="state.enabledTargets.length > 0"
        class="target-choice"
        :disabled="busy"
      >
        <legend>Install into</legend>
        <label
          v-for="target in state.enabledTargets"
          :key="target.id"
          class="target-option"
        >
          <input
            v-model="selectedTargetIds"
            type="checkbox"
            :value="target.id"
          />
          {{ target.name }}
        </label>
      </fieldset>
      <p v-else class="no-targets-note">
        No Targets are enabled yet, so this Skill will only be added to your
        Library. To use it in an AI tool now, enable a Target on the Targets
        screen first.
      </p>
      <div class="form-actions">
        <button
          type="button"
          class="primary-button"
          :disabled="busy"
          @click="install"
        >
          {{ state.step === "installing" ? "Installing…" : installLabel }}
        </button>
      </div>
    </template>
    <UnmanagedCollisionDialog
      v-if="state.step === 'choosing'"
      :skill-name="state.preview.name"
      :target-name="state.collisions[0].name"
      @skip="resolveCollision(false)"
      @overwrite="resolveCollision(true)"
    />
  </div>
</template>
