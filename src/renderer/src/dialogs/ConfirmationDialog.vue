<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef } from "vue";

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

const dialog = useTemplateRef("dialog");
const confirmButton = useTemplateRef("confirmButton");

function onKeydown(event: KeyboardEvent) {
  // A delayed check can open a dialog on a screen the user has since left.
  if (dialog.value?.checkVisibility?.() === false) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    emit("cancel");
  } else if (event.key === "Tab") {
    const first = cancelButton.value;
    const last = confirmButton.value;
    const focused = document.activeElement;
    if (
      !dialog.value?.contains(focused) ||
      focused === (event.shiftKey ? first : last)
    ) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
}

onMounted(() => {
  document.addEventListener("keydown", onKeydown, true);
  (defaultChoice === "alternative"
    ? alternativeButton.value
    : cancelButton.value
  )?.focus();
});
onBeforeUnmount(() => document.removeEventListener("keydown", onKeydown, true));
</script>

<template>
  <div class="dialog-backdrop">
    <div
      ref="dialog"
      class="dialog"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :aria-describedby="messageId"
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
        <button
          ref="confirmButton"
          type="button"
          class="danger-button"
          @click="emit('confirm')"
        >
          {{ confirmLabel }}
        </button>
      </div>
    </div>
  </div>
</template>
