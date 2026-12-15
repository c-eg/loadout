<script setup lang="ts">
import { ref } from "vue";
import LibraryScreen from "./library/LibraryScreen.vue";
import SettingsScreen from "./settings/SettingsScreen.vue";
import TargetsScreen from "./targets/TargetsScreen.vue";

const screens = [
  { id: "library", label: "Library" },
  { id: "targets", label: "Targets" },
  { id: "settings", label: "Settings" },
] as const;

type ScreenId = (typeof screens)[number]["id"];

const currentScreen = ref<ScreenId>("library");
</script>

<template>
  <div class="app-shell">
    <header class="app-header">
      <span class="app-name">
        <img src="./fold.svg" alt="" width="24" height="24" />
        Loadout
      </span>
      <nav class="app-nav" aria-label="Main">
        <button
          v-for="screen in screens"
          :key="screen.id"
          type="button"
          class="app-nav-link"
          :aria-current="currentScreen === screen.id ? 'page' : undefined"
          @click="currentScreen = screen.id"
        >
          {{ screen.label }}
        </button>
      </nav>
    </header>
    <main class="app-main">
      <LibraryScreen v-if="currentScreen === 'library'" />
      <TargetsScreen v-else-if="currentScreen === 'targets'" />
      <SettingsScreen v-else />
    </main>
  </div>
</template>
