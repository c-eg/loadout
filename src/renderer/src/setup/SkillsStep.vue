<script setup lang="ts">
import { onMounted, useTemplateRef } from "vue";
import OutlineIcon from "../icons/OutlineIcon.vue";

defineProps<{ questionId: string; progressId: string }>();
const repository = defineModel<string>({ required: true });
const emit = defineEmits<{
  find: [repository: string];
  back: [];
  skip: [];
}>();

const field = useTemplateRef("field");
onMounted(() => field.value?.focus());

function find() {
  if (repository.value.trim()) {
    emit("find", repository.value);
  }
}
</script>

<template>
  <form @submit.prevent="find">
    <input
      ref="field"
      v-model="repository"
      :aria-labelledby="questionId"
      :aria-describedby="progressId"
      class="text-input"
      type="text"
      placeholder="owner/repo or a GitHub link"
      autocomplete="off"
      spellcheck="false"
    />
    <div class="setup-actions">
      <button type="button" class="secondary-button back" @click="emit('back')">
        <OutlineIcon name="chevron-right" />Back
      </button>
      <button type="button" class="secondary-button" @click="emit('skip')">
        Skip
      </button>
      <button
        type="submit"
        class="primary-button"
        :disabled="!repository.trim()"
      >
        Find Skills
      </button>
    </div>
  </form>
</template>
