<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef, watch } from "vue";
import { handOffLostFocus } from "../focus-handoff";
import { useLibrary } from "../library/library-store";
import { focusScreenHeading } from "../screen-heading";
import SkillsStep from "./SkillsStep.vue";
import ToolsStep from "./ToolsStep.vue";

const emit = defineEmits<{ find: [repository: string]; skip: [] }>();

const library = useLibrary();
const { state, targets } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const repositoryId = useId();
const step = ref<"tools" | "skills">("tools");
// Kept here so going back doesn't lose it.
const repository = ref("");

function focusHeading() {
  focusScreenHeading(heading.value);
}
defineExpose({ focusHeading });
// An AI tool can be uninstalled while the user is on its tick.
watch(targets, () => handOffLostFocus(root.value, focusHeading));

async function back() {
  step.value = "tools";
  await nextTick();
  focusHeading();
}
</script>

<template>
  <div ref="root" class="page setup-page">
    <header>
      <p class="small muted">Step {{ step === "tools" ? 1 : 2 }} of 2</p>
      <h1 ref="heading">
        <template v-if="step === 'tools'">
          Which AI tools should Loadout manage?
        </template>
        <label v-else :for="repositoryId">Where are your first Skills?</label>
      </h1>
    </header>
    <p
      v-if="state.view === 'loaded' && library.problemOn('library')"
      role="alert"
      class="error-message"
    >
      {{ library.problemOn("library") }}
    </p>
    <ToolsStep v-if="step === 'tools'" @next="step = 'skills'" />
    <SkillsStep
      v-else
      v-model="repository"
      :field-id="repositoryId"
      @find="emit('find', $event)"
      @back="back"
      @skip="emit('skip')"
    />
  </div>
</template>
