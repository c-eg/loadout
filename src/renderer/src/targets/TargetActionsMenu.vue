<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef } from "vue";
import OutlineIcon from "../icons/OutlineIcon.vue";

const { targetName, disabled = false } = defineProps<{
  targetName: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  removeManagedSkills: [];
}>();

const open = ref(false);
const menuId = useId();
const trigger = useTemplateRef("trigger");
const menu = useTemplateRef("menu");

function menuItems() {
  return [
    ...(menu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ];
}

function isInMenu(node: EventTarget | null) {
  return (
    node instanceof Node &&
    [trigger.value, menu.value].some((part) => part?.contains(node))
  );
}

async function openMenu(focus: "first" | "last" = "first") {
  open.value = true;
  await nextTick();
  const items = menuItems();
  (focus === "first" ? items[0] : items.at(-1))?.focus();
}

// Escape or a choice hands focus back to the ⋯ button.
function closeMenu() {
  open.value = false;
  trigger.value?.focus();
}

// Focus stays wherever the user moved it, unless that left it nowhere.
function dismissMenu() {
  open.value = false;
  setTimeout(() => {
    if (document.activeElement === document.body) trigger.value?.focus();
  });
}

function toggle() {
  if (open.value) closeMenu();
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
    case "Escape":
      event.preventDefault();
      closeMenu();
      break;
  }
}

function choose(action: "removeManagedSkills") {
  closeMenu();
  emit(action);
}

// Opening moves focus into the menu, so a click elsewhere or Tab takes it out.
function dismissOnFocusElsewhere(event: FocusEvent) {
  if (open.value && !isInMenu(event.relatedTarget)) dismissMenu();
}
</script>

<template>
  <div class="target-menu">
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
        @click="choose('removeManagedSkills')"
      >
        <OutlineIcon name="trash" />
        Remove all Managed Skills
      </button>
    </div>
  </div>
</template>
