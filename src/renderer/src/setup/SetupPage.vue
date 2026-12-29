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
const progressId = useId();
const questionId = useId();
const steps = {
  tools: { number: 1, question: "Which AI tools should Loadout manage?" },
  skills: { number: 2, question: "Where are your first Skills?" },
};
const step = ref<keyof typeof steps>("tools");
// Kept here so going back doesn't lose it.
const repository = ref("");

function focusHeading() {
  focusScreenHeading(heading.value);
}

defineExpose({ focusHeading });
// An AI tool can be uninstalled while the user is on its tick.
watch(targets, () => handOffLostFocus(root.value, focusHeading));

function show(next: keyof typeof steps) {
  // A step starts at its top, however far down the last one was.
  const main = root.value?.closest("main");

  if (main) {
    main.scrollTop = 0;
  }

  step.value = next;
}

async function back() {
  show("tools");
  await nextTick();
  focusHeading();
}
</script>

<template>
  <div ref="root" class="page setup-page">
    <header>
      <p :id="progressId" class="small muted">
        Step {{ steps[step].number }} of 2
      </p>
      <h1 :id="questionId" ref="heading" :aria-describedby="progressId">
        {{ steps[step].question }}
      </h1>
    </header>
    <p
      v-if="state.view === 'loaded' && library.problemOn('library')"
      role="alert"
      class="error-message"
    >
      {{ library.problemOn("library") }}
    </p>
    <ToolsStep
      v-if="step === 'tools'"
      :question-id="questionId"
      @next="show('skills')"
    />
    <SkillsStep
      v-else
      v-model="repository"
      :question-id="questionId"
      :progress-id="progressId"
      @find="emit('find', $event)"
      @back="back"
      @skip="emit('skip')"
    />
  </div>
</template>
