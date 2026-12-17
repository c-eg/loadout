<script setup lang="ts">
import { nextTick, useId, useTemplateRef } from "vue";
import { useDismissibleMenu } from "../dismissible-menu";
import OutlineIcon from "../icons/OutlineIcon.vue";

const { targetName, disabled = false } = defineProps<{
  targetName: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  removeManagedSkills: [];
}>();

const menuId = useId();
const trigger = useTemplateRef("trigger");
const menu = useTemplateRef("menu");
const cleanup = useTemplateRef("cleanup");
const { open, closeAndRestoreFocus, dismissOnFocusElsewhere } =
  useDismissibleMenu(trigger, menu);

async function openMenu() {
  open.value = true;
  await nextTick();
  cleanup.value?.focus();
}

function toggle() {
  if (open.value) closeAndRestoreFocus();
  else void openMenu();
}

function onMenuKeydown(event: KeyboardEvent) {
  // All navigation keys lead to the sole action.
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
    event.preventDefault();
    cleanup.value?.focus();
  }
}

// Also while focus is back on the ⋯ button, such as after Shift+Tab.
function closeOnEscape(event: KeyboardEvent) {
  if (!open.value) return;
  event.preventDefault();
  closeAndRestoreFocus();
}

function removeManagedSkills() {
  closeAndRestoreFocus();
  emit("removeManagedSkills");
}
</script>

<template>
  <div class="target-menu" @keydown.esc="closeOnEscape">
    <button
      ref="trigger"
      type="button"
      class="target-menu-button"
      :aria-label="`More actions for ${targetName}`"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="menuId"
      :disabled="disabled"
      @click="toggle"
      @keydown.down.prevent="openMenu"
      @keydown.up.prevent="openMenu"
      @focusout="dismissOnFocusElsewhere"
    >
      <OutlineIcon name="more" />
    </button>
    <div
      v-show="open"
      :id="menuId"
      ref="menu"
      class="target-menu-list"
      role="menu"
      tabindex="-1"
      :aria-label="`Actions for ${targetName}`"
      @keydown="onMenuKeydown"
      @focusout="dismissOnFocusElsewhere"
    >
      <button
        type="button"
        ref="cleanup"
        class="target-menu-item target-menu-item-danger"
        role="menuitem"
        tabindex="-1"
        @click="removeManagedSkills"
      >
        <OutlineIcon name="trash" />
        Remove all Managed Skills
      </button>
    </div>
  </div>
</template>
