<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from "vue";
import AddSkillsPage from "../add/AddSkillsPage.vue";
import { handOffLostFocus } from "../focus-handoff";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { focusScreenHeading } from "../screen-heading";
import SetupPage from "../setup/SetupPage.vue";
import UpdatesPage from "../updates/UpdatesPage.vue";
import LibraryFailure from "./LibraryFailure.vue";
import { useLibraryPage, type TargetId } from "./library-page";
import { useLibrary } from "./library-store";
import SkillShelf from "./shelf/SkillShelf.vue";
import SideList from "./SideList.vue";
import type { InstallBatch, InstallJob } from "./skill-installs";
import SkillPage from "./SkillPage.vue";
import UnmanagedSkillPage from "./UnmanagedSkillPage.vue";

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ showSettings: [] }>();

const library = useLibrary();
const { state, installs } = library;
const root = useTemplateRef("root");
const failure = useTemplateRef("failure");
const shelf = useTemplateRef("shelf");
const updates = useTemplateRef("updates");
const pageView = useTemplateRef("pageView");
const addPage = useTemplateRef("addPage");

function scroller() {
  return root.value?.closest("main");
}

const {
  page,
  targetId: shownTargetId,
  target,
  skill,
  unmanaged,
  title,
  browsing,
  go,
  returnToList,
} = useLibraryPage(() => visible, scroller);
const from = computed(() => target.value?.name ?? "All Skills");

function showList(targetId?: TargetId) {
  return go({ kind: "list", targetId });
}

// Setup has nothing to update yet.
async function showUpdates() {
  const { kind } = page.value;

  if (kind === "opening") {
    page.value = { kind, updates: true };
  } else if (kind !== "setup" && kind !== "updates") {
    await go({ kind: "updates" });
  }
}

// The dropdown belongs to the page it leaves, so the next page's takes over.
async function jump(to?: TargetId | "updates") {
  if (to === "updates") {
    await showUpdates();
    updates.value?.focusJump();
  } else {
    await showList(to);
    shelf.value?.focusJump();
  }
}

async function open(chosen: { kind: "skill" | "unmanaged"; name: string }) {
  await go({ ...chosen, targetId: shownTargetId.value });
  pageView.value?.focusHeading();
}

async function back() {
  const { value } = page;

  if (value.kind !== "skill" && value.kind !== "unmanaged") {
    return;
  }

  await returnToList();

  if (visible) {
    shelf.value?.focusSkill(value.name);
  }
}

// A change can take away the Skill or the AI tool on screen.
watch([state, skill, unmanaged, target], () => {
  if (state.value.view !== "loaded") {
    return;
  }

  const { value } = page;

  if (
    (value.kind === "skill" && !skill.value) ||
    (value.kind === "unmanaged" && !unmanaged.value.length)
  ) {
    void back();
  } else if (value.kind === "list" && value.targetId && !target.value) {
    void showList();
  }
});

// What Add Skills starts from. It stays open, even if the user goes elsewhere,
// until they add something or go back.
const adding = shallowRef<{ repository?: string; review?: InstallJob }>();
const addPageKey = shallowRef(0);

async function add(repository?: string, review?: InstallJob) {
  const resuming = adding.value && !repository && !review;

  if (!resuming) {
    adding.value = { repository, review };
    addPageKey.value++;
  }

  await go({ kind: "adding", targetId: shownTargetId.value });

  if (resuming) {
    addPage.value?.focusHeading();
  }
}

async function leaveAdding(targetId?: TargetId) {
  adding.value = undefined;
  await showList(targetId);

  if (visible) {
    shelf.value?.focusHeading();
  }
}

// Every Skill just added is in this list, wherever it is on.
async function install(batch: InstallBatch, review?: InstallJob) {
  installs.enqueue(batch, review);

  // The last look at the folders can finish after the user has gone elsewhere.
  if (page.value.kind === "adding") {
    await leaveAdding();
  } else {
    adding.value = undefined;
  }
}

function reviewInstall(job: InstallJob) {
  installs.acknowledge(job);
  void add(undefined, job);
}

const pageBelowFailure = computed(
  () => page.value.kind === "setup" || page.value.kind === "adding"
);

// The failure's buttons go away while the Library is read again.
watch(
  () => state.value.view,
  () =>
    handOffLostFocus(root.value, () => focusScreenHeading(scroller() ?? null))
);

function focusHeading() {
  if (failure.value) {
    focusScreenHeading(failure.value);
  } else if (page.value.kind === "adding") {
    addPage.value?.focusHeading();
  } else if (page.value.kind === "updates") {
    updates.value?.focusHeading();
  } else if (pageView.value) {
    pageView.value.focusHeading();
  } else {
    shelf.value?.focusHeading();
  }
}

defineExpose({
  title,
  settingUp: computed(() => page.value.kind === "setup"),
  focusHeading,
  showUpdates,
  // Chosen again while already here, such as from a Skill's page.
  leavePage: back,
  async showAllSkills() {
    if (page.value.kind === "adding") {
      await leaveAdding();
    } else if (browsing.value) {
      await showList();
    }
  },
});
</script>

<template>
  <div v-show="visible" ref="root" class="library-screen">
    <div
      v-if="state.view === 'failed'"
      ref="failure"
      class="library-failure"
      :class="{ alone: !pageBelowFailure }"
    >
      <h1 v-if="!pageBelowFailure" class="visually-hidden">Library</h1>
      <LibraryFailure :message="state.message" @retry="library.retry" />
    </div>
    <LoadingSkeleton
      v-if="state.view === 'loading'"
      shape="library"
      :visible="visible"
    />
    <SetupPage
      v-if="page.kind === 'setup'"
      ref="pageView"
      @find="add"
      @skip="leaveAdding()"
    />
    <!-- Hidden rather than removed, so search and open groups survive. -->
    <div
      v-show="browsing && (state.view === 'loaded' || page.kind === 'adding')"
      class="shelf"
    >
      <SideList
        v-show="state.view === 'loaded'"
        :current="page.kind === 'updates' ? 'updates' : target?.id"
        @show="showList"
        @show-updates="showUpdates"
      />
      <!-- Keeps a draft through anything that happens to the Library meanwhile. -->
      <AddSkillsPage
        v-if="adding"
        v-show="page.kind === 'adding'"
        ref="addPage"
        :key="addPageKey"
        :visible="visible && page.kind === 'adding'"
        :from="from"
        :repository="adding.repository"
        :review="adding.review"
        @install="install"
        @leave="leaveAdding(shownTargetId)"
        @show-settings="emit('showSettings')"
      />
      <div v-show="page.kind !== 'adding'" class="view">
        <p
          v-if="
            state.view === 'loaded' &&
            page.kind !== 'updates' &&
            library.problemOn('library')
          "
          role="alert"
          class="error-message"
        >
          {{ library.problemOn("library") }}
        </p>
        <SkillShelf
          v-if="page.kind !== 'opening'"
          v-show="page.kind === 'list'"
          ref="shelf"
          :visible="visible && page.kind === 'list'"
          :target="target"
          @open="open"
          @show="jump"
          @show-updates="jump('updates')"
          @add="add()"
          @review="reviewInstall"
        />
        <UpdatesPage
          v-if="page.kind !== 'opening'"
          v-show="page.kind === 'updates'"
          ref="updates"
          :visible="visible && page.kind === 'updates'"
          @show="jump"
        />
        <SkillPage
          v-if="skill"
          ref="pageView"
          :key="skill.name"
          :skill="skill"
          :from="from"
          @back="back"
        />
        <UnmanagedSkillPage
          v-else-if="unmanaged.length"
          ref="pageView"
          :found="unmanaged"
          :from="from"
          @back="back"
        />
      </div>
    </div>
  </div>
</template>
