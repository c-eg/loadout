<script setup lang="ts">
import { useId, useTemplateRef } from "vue";
import { useModalDialog, wrapTab } from "./modal-state";

const { cancelLabel = "Cancel" } = defineProps<{
  title: string;
  // Their last answer was about files that have changed.
  again?: boolean;
  confirmLabel: string;
  cancelLabel?: string;
  alternativeLabel?: string;
}>();

const emit = defineEmits<{
  confirm: [];
  cancel: [];
  alternative: [];
}>();

const titleId = useId();
const messageId = useId();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
useModalDialog(dialog);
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
      <p v-if="again">
        The files changed after you answered, so Loadout is asking again.
      </p>
      <slot />
    </div>
    <div class="dialog-actions">
      <button
        type="button"
        class="secondary-button"
        autofocus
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
  </dialog>
</template>
