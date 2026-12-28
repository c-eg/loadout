<script setup lang="ts">
import { computed, ref, useId, useTemplateRef } from "vue";
import type {
  ActiveTarget,
  LibrarySkill,
  Target,
} from "../../../../shared/loadout-bridge";
import { useModalDialog, wrapTab } from "../../dialogs/modal-state";
import TargetIcon from "../../icons/TargetIcon.vue";
import KeepOrReplace, {
  type KeepOrReplaceAnswer,
} from "../../KeepOrReplace.vue";
import { useLibrary } from "../library-store";

const { skill, copies } = defineProps<{
  skill: LibrarySkill;
  // Several. One alone has a simpler question.
  copies: ActiveTarget[];
  // Their last answer was about files that have changed.
  again?: boolean;
}>();
const library = useLibrary();

const id = useId();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
useModalDialog(dialog);

const outcomes: Record<KeepOrReplaceAnswer, string> = {
  keep: "Loadout stops managing this copy",
  replace: "The Library version replaces it for good",
};
const answers = ref(new Map<Target["id"], KeepOrReplaceAnswer | undefined>());
const answered = computed(() =>
  copies.flatMap((copy) => {
    const answer = answers.value.get(copy.id);
    return answer ? [{ copy, answer }] : [];
  })
);
const deletes = computed(() =>
  answered.value.some(({ answer }) => answer === "replace")
);
// The user can leave some for later.
const confirmLabel = computed(() => {
  const { length } = answered.value;
  if (length && length < copies.length)
    return `Resolve ${length} of ${copies.length}`;
  return copies.length === 2 ? "Resolve both" : `Resolve all ${copies.length}`;
});

function outcomeIn(copy: ActiveTarget) {
  const answer = answers.value.get(copy.id);
  return answer && outcomes[answer];
}
function answerAll(answer: KeepOrReplaceAnswer) {
  for (const copy of copies) answers.value.set(copy.id, answer);
}
</script>

<!-- One Skill, with an answer for each AI tool it was modified in. -->
<template>
  <dialog
    ref="dialog"
    class="dialog"
    aria-modal="true"
    :aria-labelledby="`${id}-title`"
    :aria-describedby="again ? `${id}-again` : undefined"
    @cancel.prevent="library.settle"
    @keydown.tab="wrapTab"
  >
    <h2 :id="`${id}-title`" class="dialog-title">
      {{ skill.name }} was modified in {{ copies.length }} AI tools
    </h2>
    <p v-if="again" :id="`${id}-again`">
      The files have changed since you were asked.
    </p>
    <ul class="dialog-answers">
      <li v-if="copies.length > 2" class="dialog-answer">
        <b class="dialog-answer-place">All {{ copies.length }}</b>
        <span class="notice-actions">
          <button
            type="button"
            class="secondary-button small-button"
            @click="answerAll('keep')"
          >
            Keep all
          </button>
          <button
            type="button"
            class="secondary-button small-button"
            @click="answerAll('replace')"
          >
            Replace all
          </button>
        </span>
      </li>
      <li v-for="copy in copies" :key="copy.id" class="dialog-answer">
        <TargetIcon :id="copy.id" />
        <span class="dialog-answer-place">
          <b>{{ copy.name }}</b>
          <span :id="`${id}-${copy.id}`" class="small muted">{{
            outcomeIn(copy)
          }}</span>
        </span>
        <KeepOrReplace
          :model-value="answers.get(copy.id)"
          :label="`Modified copy in ${copy.name}`"
          :aria-describedby="`${id}-${copy.id}`"
          @update:model-value="answers.set(copy.id, $event)"
        />
      </li>
    </ul>
    <div class="dialog-actions">
      <button
        type="button"
        class="secondary-button"
        autofocus
        @click="library.settle"
      >
        Cancel
      </button>
      <button
        type="button"
        :class="deletes ? 'danger-button' : 'primary-button'"
        :disabled="!answered.length"
        @click="library.resolveEdits(skill, answered)"
      >
        {{ confirmLabel }}
      </button>
    </div>
  </dialog>
</template>
