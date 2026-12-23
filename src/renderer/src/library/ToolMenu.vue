<script setup lang="ts">
import { nextTick, useId, useTemplateRef } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { useDismissibleMenu } from "../dismissible-menu";
import OutlineIcon from "../icons/OutlineIcon.vue";

const { target, busy, hasAny, hasMore } = defineProps<{
  target: Target;
  busy: boolean;
  // Whether any is on here.
  hasAny: boolean;
  // Whether any Skill in the Library is off here.
  hasMore: boolean;
}>();
const emit = defineEmits<{
  openFolder: [];
  turnOnEvery: [];
  turnOffEvery: [];
  stopManaging: [];
}>();

const menuId = useId();
const pathId = useId();
const trigger = useTemplateRef("trigger");
const menu = useTemplateRef("menu");
const { open, closeAndRestoreFocus, dismissOnFocusElsewhere } =
  useDismissibleMenu(trigger, menu);

function menuItems() {
  return [
    ...(menu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ];
}

async function openMenu(start: "first" | "last" = "first") {
  if (busy) return;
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

function choose(action: () => void) {
  closeAndRestoreFocus();
  action();
}
</script>

<template>
  <div class="tool-menu" @keydown.esc="closeOnEscape">
    <button
      ref="trigger"
      type="button"
      class="icon-button"
      :aria-label="`More for ${target.name}`"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="menuId"
      :aria-disabled="busy || undefined"
      @click="toggle"
      @keydown.down.prevent="openMenu()"
      @keydown.up.prevent="openMenu('last')"
      @focusout="dismissOnFocusElsewhere"
    >
      <OutlineIcon name="more" />
    </button>
    <div v-show="open" ref="menu" class="popover tool-menu-list">
      <p :id="pathId" class="tool-menu-path">
        <code>{{ target.skillsFolder }}</code>
      </p>
      <div
        :id="menuId"
        role="menu"
        tabindex="-1"
        :aria-label="`Actions for ${target.name}`"
        @keydown="onMenuKeydown"
        @focusout="dismissOnFocusElsewhere"
      >
        <button
          type="button"
          class="menu-item"
          role="menuitem"
          tabindex="-1"
          :aria-describedby="pathId"
          @click="choose(() => emit('openFolder'))"
        >
          Open folder
        </button>
        <button
          v-if="hasMore"
          type="button"
          class="menu-item"
          role="menuitem"
          tabindex="-1"
          @click="choose(() => emit('turnOnEvery'))"
        >
          Turn on every Skill
        </button>
        <button
          v-if="hasAny"
          type="button"
          class="menu-item"
          role="menuitem"
          tabindex="-1"
          @click="choose(() => emit('turnOffEvery'))"
        >
          Turn off every Skill…
        </button>
        <hr role="separator" />
        <button
          type="button"
          class="menu-item"
          role="menuitem"
          tabindex="-1"
          @click="choose(() => emit('stopManaging'))"
        >
          Stop managing {{ target.name }}{{ hasAny ? "…" : "" }}
        </button>
      </div>
    </div>
  </div>
</template>
