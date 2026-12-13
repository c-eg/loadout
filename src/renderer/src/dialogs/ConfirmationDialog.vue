<script setup lang="ts">
import { onMounted, useId, useTemplateRef } from "vue";

withDefaults(
  defineProps<{
    title: string;
    confirmLabel: string;
    cancelLabel?: string;
    alternativeLabel?: string;
  }>(),
  { cancelLabel: "Cancel" }
);

const emit = defineEmits<{
  confirm: [];
  cancel: [];
  alternative: [];
}>();

const titleId = useId();
const messageId = useId();
const cancelButton = useTemplateRef<HTMLButtonElement>("cancelButton");

onMounted(() => cancelButton.value?.focus());
</script>

<template>
  <div class="dialog-backdrop">
    <div
      class="dialog"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :aria-describedby="messageId"
      @keydown.esc="emit('cancel')"
    >
      <h2 :id="titleId" class="dialog-title">{{ title }}</h2>
      <div :id="messageId" class="dialog-message">
        <slot />
      </div>
      <div class="dialog-actions">
        <button
          ref="cancelButton"
          type="button"
          class="secondary-button"
          @click="emit('cancel')"
        >
          {{ cancelLabel }}
        </button>
        <button
          v-if="alternativeLabel"
          type="button"
          class="secondary-button"
          @click="emit('alternative')"
        >
          {{ alternativeLabel }}
        </button>
        <button type="button" class="danger-button" @click="emit('confirm')">
          {{ confirmLabel }}
        </button>
      </div>
    </div>
  </div>
</template>
