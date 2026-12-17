<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import { topBarHeight } from "../../shared/window-chrome";
import OutlineIcon from "./icons/OutlineIcon.vue";
import LibraryScreen from "./library/LibraryScreen.vue";
import { useLoadoutBridge } from "./loadout-bridge";
import SettingsScreen from "./settings/SettingsScreen.vue";
import TargetsScreen from "./targets/TargetsScreen.vue";

const screens = [
  { id: "library", label: "Library", icon: "library" },
  { id: "targets", label: "Targets", icon: "targets" },
  { id: "settings", label: "Settings", icon: "settings" },
] as const;

type ScreenId = (typeof screens)[number]["id"];

const { platform } = useLoadoutBridge();
const currentScreen = ref<ScreenId>("library");
const content = useTemplateRef("content");
const views = {
  library: useTemplateRef("library"),
  targets: useTemplateRef("targets"),
  settings: useTemplateRef("settings"),
};
const scrollPositions: Partial<Record<ScreenId, number>> = {};
const attention = computed<Record<ScreenId, string>>(() => ({
  library: views.library.value?.attentionNote ?? "",
  targets: views.targets.value?.needsAttention ? "Needs attention" : "",
  settings: "",
}));
const attentionNoteId = useId();
const needsAttention = computed(() =>
  screens.some(({ id }) => attention.value[id])
);

// Stands in for the tabs when the top bar is too narrow for them.
const menuOpen = ref(false);
const menuId = useId();
const menuButton = useTemplateRef("menuButton");
const menuList = useTemplateRef("menuList");

function isInMenu(node: EventTarget | null) {
  return (
    node instanceof Node &&
    [menuButton.value, menuList.value].some((part) => part?.contains(node))
  );
}

// Escape or a choice hands focus back to the menu button.
function closeMenu() {
  menuOpen.value = false;
  menuButton.value?.focus();
}

function chooseFromMenu(id: ScreenId) {
  closeMenu();
  void show(id);
}

// Focus stays wherever the user moved it, unless that left it nowhere.
function dismissMenu() {
  menuOpen.value = false;
  setTimeout(() => {
    if (document.activeElement === document.body) menuButton.value?.focus();
  });
}

function dismissMenuOnClickElsewhere(event: PointerEvent) {
  if (!isInMenu(event.target)) dismissMenu();
}

function dismissMenuOnFocusElsewhere(event: FocusEvent) {
  if (menuOpen.value && !isInMenu(event.relatedTarget)) dismissMenu();
}

// The menu can't tell whether the tabs fit again, so resizing closes it.
function stopDismissingMenu() {
  document.removeEventListener("pointerdown", dismissMenuOnClickElsewhere);
  window.removeEventListener("resize", dismissMenu);
}

watch(menuOpen, (open) => {
  if (!open) {
    stopDismissingMenu();
    return;
  }
  document.addEventListener("pointerdown", dismissMenuOnClickElsewhere);
  window.addEventListener("resize", dismissMenu);
});
onBeforeUnmount(stopDismissingMenu);

// Screens stay mounted so switching keeps what the user was doing. Their data
// stays current through changes on other screens and window focus instead.
async function show(id: ScreenId) {
  const shown = currentScreen.value;
  if (id === shown) return;
  scrollPositions[shown] = content.value?.scrollTop ?? 0;
  currentScreen.value = id;
  views[id].value?.revisit();
  await nextTick();
  if (content.value) content.value.scrollTop = scrollPositions[id] ?? 0;
}

// A change on one of these screens can alter what the other shows.
function refreshOther(changed: "library" | "targets") {
  views[changed === "library" ? "targets" : "library"].value?.refresh();
}
</script>

<template>
  <div
    class="app-shell"
    :data-platform="platform"
    :style="{ '--top-bar-height': `${topBarHeight}px` }"
  >
    <header class="app-header">
      <button
        type="button"
        class="app-name"
        aria-label="Loadout"
        title="Go to Library"
        @click="show('library')"
      >
        <img src="./fold.svg" alt="" width="24" height="24" />
        <span class="app-wordmark">Loadout</span>
      </button>
      <nav
        class="app-nav"
        aria-label="Main"
        @keydown.esc="menuOpen && closeMenu()"
      >
        <div class="app-nav-fit">
          <div class="app-tabs">
            <button
              v-for="screen in screens"
              :key="screen.id"
              type="button"
              class="app-nav-link"
              :aria-current="currentScreen === screen.id ? 'page' : undefined"
              :aria-describedby="
                attention[screen.id] ? attentionNoteId + screen.id : undefined
              "
              @click="show(screen.id)"
            >
              <OutlineIcon :name="screen.icon" />
              {{ screen.label }}
              <span v-if="attention[screen.id]" class="nav-attention-dot" />
            </button>
          </div>
          <button
            ref="menuButton"
            type="button"
            class="app-nav-link app-menu-button"
            aria-label="Menu"
            :aria-expanded="menuOpen"
            :aria-controls="menuId"
            :aria-describedby="needsAttention ? attentionNoteId : undefined"
            @click="menuOpen = !menuOpen"
            @focusout="dismissMenuOnFocusElsewhere"
          >
            <OutlineIcon name="menu" />
            <span v-if="needsAttention" class="nav-attention-dot" />
          </button>
        </div>
        <ul
          v-show="menuOpen"
          :id="menuId"
          ref="menuList"
          class="app-menu"
          aria-label="Screens"
          @focusout="dismissMenuOnFocusElsewhere"
        >
          <li v-for="screen in screens" :key="screen.id">
            <button
              type="button"
              class="app-menu-item"
              :aria-current="currentScreen === screen.id ? 'page' : undefined"
              :aria-describedby="
                attention[screen.id] ? attentionNoteId + screen.id : undefined
              "
              @click="chooseFromMenu(screen.id)"
            >
              <OutlineIcon :name="screen.icon" />
              <span class="app-menu-label">{{ screen.label }}</span>
              <span v-if="attention[screen.id]" class="nav-attention-dot" />
            </button>
          </li>
        </ul>
        <span :id="attentionNoteId" hidden>Needs attention</span>
        <span
          v-for="screen in screens"
          :key="screen.id"
          :id="attentionNoteId + screen.id"
          hidden
        >
          {{ attention[screen.id] }}
        </span>
      </nav>
    </header>
    <main ref="content" class="app-content" :data-screen="currentScreen">
      <div class="app-main">
        <LibraryScreen
          v-show="currentScreen === 'library'"
          ref="library"
          @changed="refreshOther('library')"
        />
        <TargetsScreen
          v-show="currentScreen === 'targets'"
          ref="targets"
          @changed="refreshOther('targets')"
        />
        <SettingsScreen v-show="currentScreen === 'settings'" ref="settings" />
      </div>
    </main>
  </div>
</template>
