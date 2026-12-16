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
const attention = computed<Record<ScreenId, boolean>>(() => ({
  library: views.library.value?.needsAttention ?? false,
  targets: views.targets.value?.needsAttention ?? false,
  settings: false,
}));
const attentionNoteId = useId();
const needsAttention = computed(() =>
  screens.some(({ id }) => attention.value[id])
);

// Stands in for the tabs when the top bar is too narrow for them.
const menuOpen = ref(false);
const menuId = useId();
const navMenu = useTemplateRef("navMenu");
const menuButton = useTemplateRef("menuButton");

function closeMenu() {
  menuOpen.value = false;
  menuButton.value?.focus();
}

function chooseFromMenu(id: ScreenId) {
  closeMenu();
  void show(id);
}

function closeMenuOnClickElsewhere(event: PointerEvent) {
  if (!navMenu.value?.contains(event.target as Node)) menuOpen.value = false;
}

watch(menuOpen, (open) => {
  if (open) document.addEventListener("pointerdown", closeMenuOnClickElsewhere);
  else document.removeEventListener("pointerdown", closeMenuOnClickElsewhere);
});
onBeforeUnmount(() =>
  document.removeEventListener("pointerdown", closeMenuOnClickElsewhere)
);

// Screens stay mounted so switching keeps what the user was doing, and look
// again quietly in case another screen changed what they show.
async function show(id: ScreenId) {
  const shown = currentScreen.value;
  if (id === shown) return;
  scrollPositions[shown] = content.value?.scrollTop ?? 0;
  currentScreen.value = id;
  views[id].value?.refresh();
  await nextTick();
  if (content.value) content.value.scrollTop = scrollPositions[id] ?? 0;
}

function refreshOthers(source: ScreenId) {
  for (const { id } of screens) {
    if (id !== source) views[id].value?.refresh();
  }
}
</script>

<template>
  <div
    class="app-shell"
    :data-platform="platform"
    :style="{ '--top-bar-height': `${topBarHeight}px` }"
  >
    <header class="app-header">
      <span class="app-name">
        <img src="./fold.svg" alt="" width="24" height="24" />
        Loadout
      </span>
      <nav class="app-nav" aria-label="Main">
        <div class="app-tabs">
          <button
            v-for="screen in screens"
            :key="screen.id"
            type="button"
            class="app-nav-link"
            :aria-current="currentScreen === screen.id ? 'page' : undefined"
            :aria-describedby="
              attention[screen.id] ? attentionNoteId : undefined
            "
            @click="show(screen.id)"
          >
            <OutlineIcon :name="screen.icon" />
            {{ screen.label }}
            <span v-if="attention[screen.id]" class="nav-attention-dot" />
          </button>
        </div>
        <div ref="navMenu" class="app-nav-menu" @keydown.esc="closeMenu">
          <button
            ref="menuButton"
            type="button"
            class="app-nav-link app-menu-button"
            aria-label="Menu"
            :aria-expanded="menuOpen"
            :aria-controls="menuId"
            :aria-describedby="needsAttention ? attentionNoteId : undefined"
            @click="menuOpen = !menuOpen"
          >
            <OutlineIcon name="menu" />
            <span v-if="needsAttention" class="nav-attention-dot" />
          </button>
          <ul
            v-show="menuOpen"
            :id="menuId"
            class="app-menu"
            aria-label="Screens"
          >
            <li v-for="screen in screens" :key="screen.id">
              <button
                type="button"
                class="app-menu-item"
                :aria-current="currentScreen === screen.id ? 'page' : undefined"
                :aria-describedby="
                  attention[screen.id] ? attentionNoteId : undefined
                "
                @click="chooseFromMenu(screen.id)"
              >
                <OutlineIcon :name="screen.icon" />
                {{ screen.label }}
                <span v-if="attention[screen.id]" class="nav-attention-dot" />
              </button>
            </li>
          </ul>
        </div>
        <span :id="attentionNoteId" hidden>Needs attention</span>
      </nav>
    </header>
    <main ref="content" class="app-content" :data-screen="currentScreen">
      <div class="app-main">
        <LibraryScreen
          v-show="currentScreen === 'library'"
          ref="library"
          @changed="refreshOthers('library')"
        />
        <TargetsScreen
          v-show="currentScreen === 'targets'"
          ref="targets"
          @changed="refreshOthers('targets')"
        />
        <SettingsScreen v-show="currentScreen === 'settings'" ref="settings" />
      </div>
    </main>
  </div>
</template>
