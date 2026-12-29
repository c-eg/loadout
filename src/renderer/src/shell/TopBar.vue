<script setup lang="ts">
import { computed, onBeforeUnmount, useId, useTemplateRef, watch } from "vue";
import { screens, type ScreenId } from "../../../shared/loadout-bridge";
import { useDismissibleMenu } from "../dismissible-menu";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLibrary } from "../library/library-store";

defineProps<{ current: ScreenId; settingUp: boolean }>();
const emit = defineEmits<{
  home: [];
  // A tab keeps focus. The menu goes away, so its choice can't.
  chooseTab: [screen: ScreenId];
  chooseMenuItem: [screen: ScreenId];
}>();

const { installs, targets } = useLibrary();
const home = useTemplateRef("home");
const install = computed(() => installs.backgroundProgress.value);

const attention = computed<Record<ScreenId, string>>(() => ({
  library: installs.rows.value.some(({ job }) => job.stage.kind === "failed")
    ? "Couldn’t add Skills"
    : "",
  settings: targets.value.some(({ pause }) => pause)
    ? "An AI tool is paused"
    : "",
}));
const attentionNoteId = useId();
const needsAttention = computed(() =>
  screens.some(({ id }) => attention.value[id])
);

// Stands in for the tabs when the top bar is too narrow for them.
const menuId = useId();
const menuButton = useTemplateRef("menuButton");
const menuList = useTemplateRef("menuList");
const {
  open: menuOpen,
  closeAndRestoreFocus: closeMenu,
  dismiss: dismissMenu,
  dismissOnFocusElsewhere: dismissMenuOnFocusElsewhere,
} = useDismissibleMenu(menuButton, menuList);

// The menu can't tell whether the tabs fit again, so resizing closes it.
function stopDismissingOnResize() {
  window.removeEventListener("resize", dismissMenu);
}

watch(menuOpen, (open) => {
  if (open) {
    window.addEventListener("resize", dismissMenu);
  } else {
    stopDismissingOnResize();
  }
});
onBeforeUnmount(stopDismissingOnResize);

// Unlike closing it, leaves focus to whatever is shown next.
function hideMenu() {
  menuOpen.value = false;
}

defineExpose({ hideMenu, focusHome: () => home.value?.focus() });
</script>

<template>
  <header class="app-header">
    <button
      ref="home"
      type="button"
      class="app-name"
      aria-label="Loadout"
      title="Go to Library"
      @click="emit('home')"
    >
      <img src="../fold.svg" alt="" width="24" height="24" />
      <span class="app-wordmark">Loadout</span>
    </button>
    <!-- A first launch has its own way out, so there is nowhere else to go. -->
    <nav
      v-if="!settingUp || current !== 'library'"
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
            :aria-current="current === screen.id ? 'page' : undefined"
            :aria-describedby="
              attention[screen.id] ? attentionNoteId + screen.id : undefined
            "
            @click="emit('chooseTab', screen.id)"
          >
            <OutlineIcon :name="screen.id" />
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
        class="popover app-menu"
        aria-label="Screens"
        @focusout="dismissMenuOnFocusElsewhere"
      >
        <li v-for="screen in screens" :key="screen.id">
          <button
            type="button"
            class="menu-item app-menu-item"
            :aria-current="current === screen.id ? 'page' : undefined"
            :aria-describedby="
              attention[screen.id] ? attentionNoteId + screen.id : undefined
            "
            @click="emit('chooseMenuItem', screen.id)"
          >
            <OutlineIcon :name="screen.id" />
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
    <template v-if="install">
      <span class="background-install" aria-hidden="true">
        {{ install.label }}
      </span>
      <progress
        v-if="install.files !== undefined"
        class="install-rail"
        :aria-label="install.label"
        :max="install.total"
        :value="install.files"
      />
    </template>
  </header>
</template>
