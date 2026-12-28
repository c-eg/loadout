<script setup lang="ts">
import { computed, useId, useTemplateRef } from "vue";
import type { Target } from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import { useModalDialog, wrapTab } from "../../dialogs/modal-state";
import { describeStaying } from "../store/change-messages";

const { target, count, modified } = defineProps<{
  target: Target;
  // Copies deleted outside Loadout are already gone, so they don't count.
  count: number;
  // Whether any of them were modified outside Loadout.
  modified: boolean;
}>();
const emit = defineEmits<{ leave: []; remove: []; cancel: [] }>();

const titleId = useId();
const helpId = useId();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
useModalDialog(dialog);
const them = computed(() => (count === 1 ? "it" : "them"));
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    role="alertdialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    :aria-describedby="helpId"
    @cancel.prevent="emit('cancel')"
    @keydown.tab="wrapTab"
  >
    <h2 :id="titleId" class="dialog-title">Stop managing {{ target.name }}?</h2>
    <p :id="helpId">
      Loadout put {{ countLabel(count, "Skill") }} in {{ target.name }}. What
      should happen to {{ them }}?
    </p>
    <button type="button" class="big-choice" @click="emit('leave')">
      <b>Leave {{ them }} in {{ target.name }}</b>
      <span class="small muted">
        {{ count === 1 ? "It keeps" : "They keep" }} working, but Loadout won’t
        update {{ them }}.
      </span>
    </button>
    <button
      type="button"
      class="big-choice destructive"
      @click="emit('remove')"
    >
      <b>Delete {{ them }} from {{ target.name }}</b>
      <span class="small muted">
        {{ describeStaying(modified) }}
      </span>
    </button>
    <div class="dialog-actions">
      <button
        type="button"
        class="secondary-button"
        autofocus
        @click="emit('cancel')"
      >
        Cancel
      </button>
    </div>
  </dialog>
</template>
