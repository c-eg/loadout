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
const { open, closeAndRestoreFocus, dismissOnFocusElsewhere } =
  useDismissibleMenu(trigger, menu);

function menuItems() {
  if (!menu.value) return [];
  return [
    ...menu.value.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not(:disabled)'
    ),
  ].filter((item) => getComputedStyle(item).display !== "none");
}

async function openMenu(start: "first" | "last" = "first") {
  if (disabled) return;
  open.value = true;
  await nextTick();
  menuItems()
    .at(start === "first" ? 0 : -1)
    ?.focus();
}

function toggle() {
  if (open.value) closeAndRestoreFocus();
  else void openMenu();
}

function onMenuKeydown(event: KeyboardEvent) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const items = menuItems();
  const current = items.findIndex((item) => item === document.activeElement);
  if (event.key === "Home") items[0]?.focus();
  else if (event.key === "End") items.at(-1)?.focus();
  else if (event.key === "ArrowUp")
    items.at(current > 0 ? current - 1 : -1)?.focus();
  else (items[current + 1] ?? items[0])?.focus();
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
      :aria-disabled="disabled || undefined"
      @click="toggle"
      @keydown.down.prevent="openMenu()"
      @keydown.up.prevent="openMenu('last')"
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
