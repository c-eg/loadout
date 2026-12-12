<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from "vue";
import type {
  CustomTarget,
  CustomTargetProblem,
} from "../../../shared/loadout-bridge";
import { messageOf } from "../error-message";
import { useLoadoutBridge } from "../loadout-bridge";

type FormState =
  | { status: "closed" }
  | { status: "editing"; problems: CustomTargetProblem[] }
  | { status: "saving" };

const emit = defineEmits<{
  added: [target: CustomTarget];
  failed: [message: string];
}>();

const bridge = useLoadoutBridge();
const form = ref<FormState>({ status: "closed" });
const name = ref("");
const skillsDir = ref("");
const addButton = useTemplateRef("add-button");
const nameInput = useTemplateRef("name-input");
const headingId = useId();
const nameId = useId();
const nameProblemId = useId();
const folderProblemId = useId();

function problemWith(field: CustomTargetProblem["field"]): string | undefined {
  return form.value.status === "editing"
    ? form.value.problems.find((problem) => problem.field === field)?.message
    : undefined;
}

const nameProblem = computed(() => problemWith("name"));
const folderProblem = computed(() => problemWith("skillsDir"));

async function pickFolder(): Promise<string | undefined> {
  try {
    return await bridge.chooseFolder();
  } catch (error) {
    emit(
      "failed",
      `loadout couldn't open the folder picker: ${messageOf(error)}`
    );
    return undefined;
  }
}

async function startAdding() {
  const chosenFolder = await pickFolder();
  if (chosenFolder === undefined) {
    return;
  }
  name.value = "";
  skillsDir.value = chosenFolder;
  form.value = { status: "editing", problems: [] };
  await nextTick();
  nameInput.value?.focus();
}

async function close() {
  form.value = { status: "closed" };
  await nextTick();
  addButton.value?.focus();
}

async function chooseDifferentFolder() {
  const chosenFolder = await pickFolder();
  if (chosenFolder === undefined || form.value.status !== "editing") {
    return;
  }
  skillsDir.value = chosenFolder;
  form.value = {
    status: "editing",
    problems: form.value.problems.filter(
      (problem) => problem.field !== "skillsDir"
    ),
  };
}

async function save() {
  form.value = { status: "saving" };
  try {
    const result = await bridge.addCustomTarget({
      name: name.value,
      skillsDir: skillsDir.value,
    });
    if (result.status === "added") {
      emit("added", result.target);
      await close();
    } else {
      form.value = { status: "editing", problems: result.problems };
    }
  } catch (error) {
    form.value = { status: "editing", problems: [] };
    emit("failed", `loadout couldn't save this Target: ${messageOf(error)}`);
  }
}
</script>

<template>
  <button
    v-if="form.status === 'closed'"
    ref="add-button"
    type="button"
    class="button add-custom-target"
    @click="startAdding"
  >
    Add Custom Target
  </button>
  <form
    v-else
    class="custom-target-form"
    :aria-labelledby="headingId"
    novalidate
    @submit.prevent="save"
  >
    <h3 :id="headingId" class="custom-target-form-title">Add Custom Target</h3>
    <div class="form-field">
      <label :for="nameId">Name</label>
      <input
        :id="nameId"
        ref="name-input"
        v-model="name"
        type="text"
        autocomplete="off"
        :aria-invalid="nameProblem !== undefined"
        :aria-describedby="nameProblem ? nameProblemId : undefined"
      />
      <p v-if="nameProblem" :id="nameProblemId" class="field-problem">
        {{ nameProblem }}
      </p>
    </div>
    <div class="form-field">
      <span>Folder</span>
      <div class="folder-choice">
        <code class="target-path">{{ skillsDir }}</code>
        <button
          type="button"
          class="button button-secondary"
          :aria-describedby="folderProblem ? folderProblemId : undefined"
          @click="chooseDifferentFolder"
        >
          Choose a different folder…
        </button>
      </div>
      <p v-if="folderProblem" :id="folderProblemId" class="field-problem">
        {{ folderProblem }}
      </p>
    </div>
    <div class="form-actions">
      <button type="submit" class="button" :disabled="form.status === 'saving'">
        Save Target
      </button>
      <button type="button" class="button button-secondary" @click="close">
        Cancel
      </button>
    </div>
  </form>
</template>
