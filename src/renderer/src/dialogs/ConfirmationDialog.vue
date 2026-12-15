<script setup lang="ts">
import { onMounted, useId, useTemplateRef } from "vue";

type ConfirmationDialogProps = {
  title: string;
  confirmLabel: string;
  cancelLabel?: string;
} & (
  | {
      alternativeLabel?: undefined;
      // The button focused when the dialog opens, so Enter chooses it.
      defaultChoice?: "cancel";
    }
  | {
      alternativeLabel: string;
      defaultChoice?: "cancel" | "alternative";
    }
);

const {
  title,
  confirmLabel,
  cancelLabel = "Cancel",
  alternativeLabel,
  defaultChoice = "cancel",
} = defineProps<ConfirmationDialogProps>();

const emit = defineEmits<{
  confirm: [];
  cancel: [];
  alternative: [];
}>();

const titleId = useId();
const messageId = useId();
const cancelButton = useTemplateRef<HTMLButtonElement>("cancelButton");
const alternativeButton =
  useTemplateRef<HTMLButtonElement>("alternativeButton");

onMounted(() =>
  (defaultChoice === "alternative" && alternativeButton.value
    ? alternativeButton.value
    : cancelButton.value
  )?.focus()
);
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
          ref="alternativeButton"
          type="button"
          :class="
            defaultChoice === 'alternative'
              ? 'primary-button'
              : 'secondary-button'
          "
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
