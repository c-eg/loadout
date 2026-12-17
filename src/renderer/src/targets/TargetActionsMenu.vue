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
const { open, close, dismissOnFocusElsewhere } = useDismissibleMenu(
  trigger,
  menu
);

function menuItems() {
  return [
    ...(menu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ];
}

async function openMenu(focus: "first" | "last" = "first") {
  open.value = true;
  await nextTick();
  const items = menuItems();
  (focus === "first" ? items[0] : items.at(-1))?.focus();
}

function toggle() {
  if (open.value) close();
  else void openMenu();
}

function onTriggerKeydown(event: KeyboardEvent) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  void openMenu(event.key === "ArrowDown" ? "first" : "last");
}

function onMenuKeydown(event: KeyboardEvent) {
  const items = menuItems();
  const current = items.indexOf(document.activeElement as HTMLElement);
  const moveTo = (index: number) => {
    event.preventDefault();
    items[(index + items.length) % items.length]?.focus();
  };
  switch (event.key) {
    case "ArrowDown":
      moveTo(current + 1);
      break;
    case "ArrowUp":
      moveTo(current - 1);
      break;
    case "Home":
      moveTo(0);
      break;
    case "End":
      moveTo(items.length - 1);
      break;
  }
}

// Also while focus is back on the ⋯ button, such as after Shift+Tab.
function closeOnEscape(event: KeyboardEvent) {
  if (!open.value) return;
  event.preventDefault();
  close();
}

function removeManagedSkills() {
  close();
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
      @keydown="onTriggerKeydown"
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
