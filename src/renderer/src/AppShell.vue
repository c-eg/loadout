<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  useTemplateRef,
  watch,
  watchEffect,
} from "vue";
import {
  screens,
  type Destination,
  type ScreenId,
} from "../../shared/loadout-bridge";
import { topBarHeight } from "../../shared/window-chrome";
import type { Announcement } from "./announcements";
import { provideGitHubConnection } from "./github/github-connection";
import LibraryDialogs from "./library/dialogs/LibraryDialogs.vue";
import { provideLibrary } from "./library/library-store";
import LibraryScreen from "./library/LibraryScreen.vue";
import { useLoadoutBridge } from "./loadout-bridge";
import { focusScreenHeading } from "./screen-heading";
import SettingsScreen from "./settings/SettingsScreen.vue";
import NotificationStack from "./shell/NotificationStack.vue";
import { useRequestedDestination } from "./shell/requested-destination";
import TopBar from "./shell/TopBar.vue";

defineProps<{ announcements: Announcement[] }>();

const { platform } = useLoadoutBridge();
const currentScreen = ref<ScreenId>("library");
const connection = provideGitHubConnection({
  accountChanged: () => void library.checks.refreshWait(),
  openSettings: () => void showGitHub(),
});
const library = provideLibrary({
  screen: currentScreen,
  openUpdates: () => void openUpdates(),
  setUpGitHub: connection.openSettings,
});

const content = useTemplateRef("content");
const topBar = useTemplateRef("topBar");
const views = {
  library: useTemplateRef<InstanceType<typeof LibraryScreen>>("libraryScreen"),
  settings:
    useTemplateRef<InstanceType<typeof SettingsScreen>>("settingsScreen"),
};
const settingUp = computed(() => !!views.library.value?.settingUp);
watchEffect(() => {
  const screen = screens.find(({ id }) => id === currentScreen.value);

  if (!screen) {
    return;
  }

  const title =
    screen.id === "library"
      ? (views.library.value?.title ?? screen.label)
      : screen.label;
  document.title = `${title} — Loadout`;
});

function focusHome() {
  topBar.value?.focusHome();
}

function focusMain() {
  views[currentScreen.value].value?.focusHeading();

  // There is no heading until the Library opens.
  if (!content.value?.contains(document.activeElement)) {
    focusScreenHeading(content.value);
  }
}

function focusShown(options?: FocusOptions) {
  // Focusing an offscreen heading would undo the restored scroll position.
  if (options?.preventScroll && content.value?.scrollTop) {
    return focusScreenHeading(content.value, options);
  }

  focusMain();
}

// Screens stay mounted so switching keeps what the user was doing.
const scrollPositions: Partial<Record<ScreenId, number>> = {};

async function show(id: ScreenId) {
  const shown = currentScreen.value;

  if (id === shown) {
    return;
  }

  scrollPositions[shown] = content.value?.scrollTop ?? 0;
  currentScreen.value = id;
  // Only what couldn't be opened needs another read.
  library.retry();
  connection.retryLoad();
  await nextTick();

  if (content.value) {
    content.value.scrollTop = scrollPositions[id] ?? 0;
  }
}

async function showAndFocus(id: ScreenId, options?: FocusOptions) {
  topBar.value?.hideMenu();
  await show(id);
  focusShown(options);
}

async function openUpdates(options?: FocusOptions) {
  topBar.value?.hideMenu();
  await show("library");
  await views.library.value?.showUpdates();
  focusShown(options);
}

function chooseTab(id: ScreenId) {
  if (id === "library" && id === currentScreen.value) {
    void views.library.value?.leavePage();
  }
  // Setup has no tabs to leave focus on.
  else if (id === "library" && settingUp.value) {
    void showAndFocus(id);
  } else {
    void show(id);
  }
}

async function goHome() {
  await show("library");
  void views.library.value?.showAllSkills();
}

async function showTools() {
  await show("settings");
  views.settings.value?.focusTools();
}

async function showGitHub() {
  await show("settings");
  views.settings.value?.focusGitHub();
}

// The tray lists Updates beside Library, so there Library means its list.
async function follow(destination: Destination) {
  const options = { preventScroll: true };

  if (destination === "updates") {
    return openUpdates(options);
  }

  const leaving = destination === "library" && library.updatesShown.value;

  if (leaving) {
    await views.library.value?.showAllSkills();
  }

  if (leaving || destination !== currentScreen.value) {
    await showAndFocus(destination, options);
  }
}

useRequestedDestination(currentScreen, follow);

// Add scroll room below the last control without moving the existing rows.
function makeRoomForToasts(height: number) {
  content.value?.style.setProperty("--toast-height", `${height}px`);

  // A notification can arrive over the control the user is on.
  if (height) {
    content.value
      ?.querySelector(":focus-visible")
      ?.scrollIntoView({ block: "nearest" });
  }
}

// An explanation above the user's place pushes it down, maybe out of view.
watch(
  () => library.problemOn(library.currentDestination.value),
  async (problem) => {
    if (!problem) {
      return;
    }

    await nextTick();
    content.value
      ?.querySelector(":focus")
      ?.scrollIntoView?.({ block: "nearest" });
  }
);
</script>

<template>
  <div
    class="app-shell"
    :data-platform="platform"
    :style="{ '--top-bar-height': `${topBarHeight}px` }"
  >
    <a class="skip-link" href="#main" @click.prevent="focusMain">
      Skip to main content
    </a>
    <TopBar
      ref="topBar"
      :current="currentScreen"
      :setting-up="settingUp"
      @home="goHome"
      @choose-tab="chooseTab"
      @choose-menu-item="showAndFocus($event)"
    />
    <main
      id="main"
      ref="content"
      class="app-content"
      :data-screen="currentScreen"
    >
      <LibraryScreen
        ref="libraryScreen"
        :visible="currentScreen === 'library'"
        @show-settings="showTools"
      />
      <SettingsScreen
        ref="settingsScreen"
        :visible="currentScreen === 'settings'"
      />
    </main>
    <LibraryDialogs
      :screen="library.currentDestination.value"
      :focus-fallback="focusMain"
    />
    <div class="visually-hidden" aria-live="polite">
      <div v-for="{ id, message } in announcements" :key="id">
        {{ message }}
      </div>
    </div>
    <NotificationStack
      :focus-fallback="focusHome"
      @resize="makeRoomForToasts"
    />
  </div>
</template>
