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
  type NavigationDestination,
  type ScreenId,
} from "../../shared/loadout-bridge";
import { topBarHeight } from "../../shared/window-chrome";
import { provideAnnouncer } from "./announcements";
import { useModalOpen } from "./dialogs/modal-state";
import { useDismissibleMenu } from "./dismissible-menu";
import OutlineIcon from "./icons/OutlineIcon.vue";
import LibraryScreen from "./library/LibraryScreen.vue";
import { useLoadoutBridge } from "./loadout-bridge";
import { focusScreenHeading } from "./screen-heading";
import SettingsScreen from "./settings/SettingsScreen.vue";
import TargetsScreen from "./targets/TargetsScreen.vue";
import { useToasts, type Toast } from "./toasts";
import NotificationToast from "./NotificationToast.vue";

const { platform, onNavigate } = useLoadoutBridge();
const { visible: visibleToasts, getToast } = useToasts();
const modalOpen = useModalOpen();
const { announcements, announcementDialog } = provideAnnouncer(modalOpen);
// Keep timers and live regions mounted for unchanged toasts. The store can
// still retire or replace them, but only present new messages after close.
const notifications = computed<Toast[]>((previous = []) =>
  modalOpen.value
    ? previous.filter((toast) => getToast(toast.id) === toast)
    : visibleToasts.value
);
const currentScreen = ref<ScreenId>("library");
const content = useTemplateRef("content");
const home = useTemplateRef("home");
const toastRegion = useTemplateRef("toastRegion");

// Add scroll room below the last control without moving the existing rows.
onMounted(() => {
  if (!window.ResizeObserver || !toastRegion.value) return;
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      content.value?.style.setProperty(
        "--toast-height",
        `${entry.contentRect.height}px`
      );
      if (entry.contentRect.height) {
        views.settings.value?.revealApproval();
        views.library.value?.revealRowFocus();
      }
    }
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
  library: useTemplateRef<InstanceType<typeof LibraryScreen>>("library"),
  targets: useTemplateRef<InstanceType<typeof TargetsScreen>>("targets"),
  settings: useTemplateRef<InstanceType<typeof SettingsScreen>>("settings"),
};
const install = computed(() => views.library.value?.backgroundProgress);
watchEffect(() => {
  const screen = screens.find(({ id }) => id === currentScreen.value)!;
  const title =
    screen.id === "library" && views.library.value?.adding
      ? "Add Skill"
      : screen.label;
  document.title = `${title} — Loadout`;
});

function focusMain() {
  views[currentScreen.value].value?.focusHeading();
}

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

// Switching screens unmounts the current dialog. Keep the latest click
// until the user finishes the decision, unless they navigate away first.
const pendingDestination = shallowRef<NavigationDestination>();
onBeforeUnmount(
  onNavigate((destination) => {
    pendingDestination.value = destination;
  })
);
watch(currentScreen, () => {
  pendingDestination.value = undefined;
});
watch(
  [pendingDestination, modalOpen],
  async ([destination, blocked]) => {
    if (!destination || blocked) return;
    pendingDestination.value = undefined;
    if (typeof destination === "string") {
      if (destination === currentScreen.value) return;
      return showAndFocus(destination, { preventScroll: true });
    }
    await show("library");
    views.library.value?.openResult(destination);
    // Inspection saves the current position before scrolling to the first failure.
    if (destination.kind !== "affected" && content.value)
      content.value.scrollTop = 0;
  },
  { flush: "post" }
);

async function signInFromLibrary() {
  await show("settings");
  views.settings.value?.signInFromLibrary();
}

let libraryPosition:
  { top: number; focus: HTMLElement | null; padding: number } | undefined;
// The last row may have been scrolled above a persistent warning. Keep
// just the space needed to restore it until the user scrolls back up.
const scrollRoom = ref(0);
function releaseScrollRoom() {
  const main = content.value;
  if (!scrollRoom.value || !main || currentScreen.value !== "library") return;
  if (
    main.scrollTop + main.clientHeight <=
    main.scrollHeight - scrollRoom.value
  )
    scrollRoom.value = 0;
}

async function inspectionChanged(active: boolean) {
  const main = content.value;
  if (!main) return;
  const visible = currentScreen.value === "library";
  if (active) {
    libraryPosition ??= {
      top: visible ? main.scrollTop : (scrollPositions.library ?? 0),
      focus: visible ? returnFocus : null,
      padding: Number.parseFloat(getComputedStyle(main).paddingBottom),
    };
    scrollRoom.value = 0;
    await show("library");
    main.scrollTop = 0;
  } else if (libraryPosition) {
    const { top, focus, padding } = libraryPosition;
    libraryPosition = undefined;
    scrollPositions.library = top;
    await nextTick();
    if (currentScreen.value !== "library") return;
    if (padding && main.clientHeight) {
      const shortage = top + main.clientHeight - main.scrollHeight;
      if (shortage > 0) {
        scrollRoom.value = Math.min(shortage, padding);
        await nextTick();
      }
    }
    main.scrollTop = top;
    if (document.activeElement !== document.body) return;
    focus?.focus({ preventScroll: true });
    if (document.activeElement === document.body)
      views.library.value?.focusFilters();
  }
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
              @click="showAndFocus(screen.id)"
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
      @scroll="releaseScrollRoom"
      :style="{ '--library-scroll-room': scrollRoom + 'px' }"
    >
      <div class="app-main">
        <LibraryScreen
          :visible="currentScreen === 'library'"
          :git-hub-access="views.settings.value?.gitHubAccess"
          ref="library"
          @changed="refreshOther('library')"
          @show-targets="showAndFocus('targets')"
          @sign-in="signInFromLibrary"
          @inspection-changed="inspectionChanged"
        />
        <TargetsScreen
          :visible="currentScreen === 'targets'"
          ref="targets"
          @changed="refreshOther('targets')"
        />
        <SettingsScreen
          v-show="currentScreen === 'settings'"
          :visible="currentScreen === 'settings'"
          ref="settings"
          @account-changed="views.library.value?.refreshWait()"
          @return-to-library="showAndFocus('library')"
        />
      </div>
    </main>
    <Teleport
      :to="announcementDialog ?? 'body'"
      :disabled="!announcementDialog"
    >
      <div class="visually-hidden" aria-live="polite">
        <div v-for="{ id, message } in announcements" :key="id">
          {{ message }}
        </div>
      </div>
    </Teleport>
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
