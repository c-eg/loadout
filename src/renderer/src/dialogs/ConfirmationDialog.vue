<script setup lang="ts">
import { useId, useTemplateRef } from "vue";
import { useModalDialog } from "./modal-state";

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
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
useModalDialog(dialog);

// Electron can move focus to the document at either end of a native modal.
// Let Chromium handle travel between controls, including any in the slot.
function wrapTab(event: KeyboardEvent) {
  if (!dialog.value) return;
  const stops = [...dialog.value.querySelectorAll<HTMLElement>("*")].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(":disabled") &&
      element.checkVisibility?.({ visibilityProperty: true }) !== false
  );
  const first = stops[0];
  const last = stops.at(-1);
  if (event.target === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    role="alertdialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    :aria-describedby="messageId"
    @cancel.prevent="emit('cancel')"
    @keydown.tab="wrapTab"
  >
    <h2 :id="titleId" class="dialog-title">{{ title }}</h2>
    <div :id="messageId" class="dialog-message">
      <slot />
    </div>
    <div class="dialog-actions">
      <button
        :autofocus="defaultChoice === 'cancel'"
        type="button"
        class="secondary-button"
        @click="emit('cancel')"
      >
        {{ cancelLabel }}
      </button>
      <button
        v-if="alternativeLabel"
        :autofocus="defaultChoice === 'alternative'"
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
  </dialog>
</template>
