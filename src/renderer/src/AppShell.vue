<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
  watchEffect,
} from "vue";
import {
  screens,
  type ScreenId,
  type Target,
} from "../../shared/loadout-bridge";
import { topBarHeight } from "../../shared/window-chrome";
import type { Announcement } from "./announcements";
import { useModalOpen } from "./dialogs/modal-state";
import { useDismissibleMenu } from "./dismissible-menu";
import { provideGitHubAccount } from "./github/github-account";
import GitHubSignInDialog from "./github/GitHubSignInDialog.vue";
import OutlineIcon from "./icons/OutlineIcon.vue";
import { provideLibrary } from "./library/library-store";
import LibraryDialogs from "./library/LibraryDialogs.vue";
import LibraryScreen from "./library/LibraryScreen.vue";
import { useLoadoutBridge } from "./loadout-bridge";
import NotificationToast from "./NotificationToast.vue";
import { focusScreenHeading } from "./screen-heading";
import SettingsScreen from "./settings/SettingsScreen.vue";
import { useToasts, type Toast } from "./toasts";
import UpdatesScreen from "./updates/UpdatesScreen.vue";

defineProps<{ announcements: Announcement[] }>();

const { platform, onNavigate } = useLoadoutBridge();
const { visible: visibleToasts, getToast } = useToasts();
const modalOpen = useModalOpen();
// Keep timers and live regions mounted for unchanged toasts. The store can
// still retire or replace them, but only present new messages after close.
const notifications = computed<Toast[]>((previous = []) =>
  modalOpen.value
    ? previous.filter((toast) => getToast(toast.id) === toast)
    : visibleToasts.value
);
const currentScreen = ref<ScreenId>("library");
const account = provideGitHubAccount(() => void library.checks.refreshWait());
const library = provideLibrary({
  screen: currentScreen,
  openUpdates: () => void showAndFocus("updates"),
  signIn: account.signIn,
});

const content = useTemplateRef("content");
const home = useTemplateRef("home");
const toastRegion = useTemplateRef("toastRegion");

// Add scroll room below the last control without moving the existing rows.
onMounted(() => {
  if (!window.ResizeObserver || !toastRegion.value) return;
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    content.value?.style.setProperty(
      "--toast-height",
      `${entry.contentRect.height}px`
    );
    // A notification can arrive over the control the user is on.
    if (entry.contentRect.height)
      content.value
        ?.querySelector(":focus-visible")
        ?.scrollIntoView({ block: "nearest" });
  });
  observer.observe(toastRegion.value);
  onBeforeUnmount(() => observer.disconnect());
});

let returnFocus: HTMLElement | null = null;

function rememberFocus({ relatedTarget }: FocusEvent) {
  if (
    relatedTarget instanceof HTMLElement &&
    !toastRegion.value?.contains(relatedTarget)
  )
    returnFocus = relatedTarget;
}

// Dismissal, resolution or replacement can remove the focused button.
// Keep the same position in the stack, unless an action moved focus itself.
watch(notifications, async () => {
  const region = toastRegion.value;
  const focused = document.activeElement;
  if (!region || !focused || !region.contains(focused)) return;
  const index = [...region.children].findIndex((child) =>
    child.contains(focused)
  );
  await nextTick();
  if (focused.isConnected || document.activeElement !== document.body) return;
  const buttons = region.querySelectorAll<HTMLButtonElement>(".toast-dismiss");
  if (buttons.length) {
    buttons[Math.min(index, buttons.length - 1)]?.focus();
    return;
  }
  returnFocus?.focus();
  returnFocus = null;
  if (document.activeElement === document.body) home.value?.focus();
});

const views = {
  library: useTemplateRef<InstanceType<typeof LibraryScreen>>("libraryScreen"),
  updates: useTemplateRef<InstanceType<typeof UpdatesScreen>>("updatesScreen"),
  settings:
    useTemplateRef<InstanceType<typeof SettingsScreen>>("settingsScreen"),
};
const install = computed(() => library.installs.backgroundProgress.value);
const settingUp = computed(() => !!views.library.value?.settingUp);
watchEffect(() => {
  const screen = screens.find(({ id }) => id === currentScreen.value)!;
  const title =
    screen.id === "library"
      ? (views.library.value?.title ?? screen.label)
      : screen.label;
  document.title = `${title} — Loadout`;
});

function focusMain() {
  views[currentScreen.value].value?.focusHeading();
  // There is no heading until the Library opens.
  if (!content.value?.contains(document.activeElement))
    focusScreenHeading(content.value);
}

// An explanation above the user's place pushes it down, maybe out of view.
watch(
  () => library.problemOn(currentScreen.value),
  async (problem) => {
    if (!problem) return;
    await nextTick();
    content.value
      ?.querySelector(":focus")
      ?.scrollIntoView?.({ block: "nearest" });
  }
);

const scrollPositions: Partial<Record<ScreenId, number>> = {};
const attention = computed<Record<ScreenId, string>>(() => {
  const { value: decisions } = library.decisionCount;
  return {
    library: library.installs.rows.value.some(
      ({ job }) => job.stage.kind === "failed"
    )
      ? "Installation failed"
      : "",
    updates: decisions
      ? `${decisions} ${decisions === 1 ? "Skill needs" : "Skills need"} a decision`
      : "",
    settings: library.targets.value.some(({ pause }) => pause)
      ? "An AI tool is paused"
      : "",
  };
});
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

async function showAndFocus(id: ScreenId, options?: FocusOptions) {
  menuOpen.value = false;
  await show(id);
  // Focusing an offscreen heading would undo the restored scroll position.
  if (options?.preventScroll && content.value?.scrollTop)
    return focusScreenHeading(content.value, options);
  focusMain();
}

// The menu can't tell whether the tabs fit again, so resizing closes it.
function stopDismissingOnResize() {
  window.removeEventListener("resize", dismissMenu);
}

watch(menuOpen, (open) => {
  if (open) window.addEventListener("resize", dismissMenu);
  else stopDismissingOnResize();
});
onBeforeUnmount(stopDismissingOnResize);

// Screens stay mounted so switching keeps what the user was doing.
async function show(id: ScreenId) {
  const shown = currentScreen.value;
  if (id === shown) return;
  scrollPositions[shown] = content.value?.scrollTop ?? 0;
  currentScreen.value = id;
  // Only what couldn't be opened needs another read.
  library.retry();
  account.refresh();
  await nextTick();
  if (content.value) content.value.scrollTop = scrollPositions[id] ?? 0;
}

function chooseTab(id: ScreenId) {
  if (id === "library" && id === currentScreen.value)
    void views.library.value?.leavePage();
  // Setup has no tabs to leave focus on.
  else if (id === "library" && settingUp.value) void showAndFocus(id);
  else void show(id);
}

async function goHome() {
  await show("library");
  views.library.value?.showAllSkills();
}

async function showTools() {
  await show("settings");
  views.settings.value?.focusTools();
}

async function chooseSkills({ id }: Target) {
  await show("library");
  await views.library.value?.showTarget(id);
}

// Switching screens unmounts the current dialog. Keep the latest request
// until the user finishes the decision, unless they navigate away first.
const pendingScreen = shallowRef<ScreenId>();
onBeforeUnmount(
  onNavigate((screen) => {
    pendingScreen.value = screen;
  })
);
watch(currentScreen, () => {
  pendingScreen.value = undefined;
});
watch(
  [pendingScreen, modalOpen],
  ([screen, blocked]) => {
    if (!screen || blocked) return;
    pendingScreen.value = undefined;
    if (screen !== currentScreen.value)
      void showAndFocus(screen, { preventScroll: true });
  },
  { flush: "post" }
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
    <header class="app-header">
      <button
        ref="home"
        type="button"
        class="app-name"
        aria-label="Loadout"
        title="Go to Library"
        @click="goHome"
      >
        <img src="./fold.svg" alt="" width="24" height="24" />
        <span class="app-wordmark">Loadout</span>
      </button>
      <!-- A first launch has its own way out, so there is nowhere else to go. -->
      <nav
        v-if="!settingUp || currentScreen !== 'library'"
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
              @click="chooseTab(screen.id)"
            >
              <OutlineIcon
                :name="screen.id === 'updates' ? 'update' : screen.id"
              />
              {{ screen.label }}
              <span
                v-if="screen.id === 'updates' && library.decisionCount.value"
                class="nav-count"
                aria-hidden="true"
                >{{ library.decisionCount.value }}</span
              >
              <span
                v-else-if="attention[screen.id]"
                class="nav-attention-dot"
              />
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
              :aria-current="currentScreen === screen.id ? 'page' : undefined"
              :aria-describedby="
                attention[screen.id] ? attentionNoteId + screen.id : undefined
              "
              @click="showAndFocus(screen.id)"
            >
              <OutlineIcon
                :name="screen.id === 'updates' ? 'update' : screen.id"
              />
              <span class="app-menu-label">{{ screen.label }}</span>
              <span
                v-if="screen.id === 'updates' && library.decisionCount.value"
                class="nav-count"
                aria-hidden="true"
                >{{ library.decisionCount.value }}</span
              >
              <span
                v-else-if="attention[screen.id]"
                class="nav-attention-dot"
              />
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
          {{ install.label
          }}<template v-if="install.files !== undefined">
            · {{ Math.floor((install.files * 100) / install.total) }}%</template
          >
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
        @show-updates="showAndFocus('updates')"
      />
      <UpdatesScreen
        ref="updatesScreen"
        :visible="currentScreen === 'updates'"
      />
      <SettingsScreen
        ref="settingsScreen"
        :visible="currentScreen === 'settings'"
        @choose-skills="chooseSkills"
      />
    </main>
    <LibraryDialogs :screen="currentScreen" :focus-fallback="focusMain" />
    <GitHubSignInDialog v-if="account.signingIn.value" />
    <div class="visually-hidden" aria-live="polite">
      <div v-for="{ id, message } in announcements" :key="id">
        {{ message }}
      </div>
    </div>
    <section
      ref="toastRegion"
      :aria-label="notifications.length ? 'Notifications' : undefined"
      class="toasts"
      @focusin="rememberFocus"
    >
      <NotificationToast
        v-for="toast in notifications"
        :key="toast.id"
        :toast="toast"
      />
    </section>
  </div>
</template>
