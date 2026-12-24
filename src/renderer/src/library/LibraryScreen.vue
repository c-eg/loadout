<script setup lang="ts">
import {
  computed,
  nextTick,
  shallowRef,
  useTemplateRef,
  watch,
  watchEffect,
} from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import AddSkillsPage from "../add/AddSkillsPage.vue";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { focusScreenHeading } from "../screen-heading";
import SetupPage from "../setup/SetupPage.vue";
import UpdatesPage from "../updates/UpdatesPage.vue";
import { useLibrary } from "./library-store";
import UnmanagedSkillPage from "./UnmanagedSkillPage.vue";
import SideList from "./SideList.vue";
import type { InstallBatch, InstallJob } from "./skill-installs";
import SkillPage from "./SkillPage.vue";
import SkillShelf from "./SkillShelf.vue";

type TargetId = Target["id"];
type Place =
  // Asked for Updates before the Library was read, such as by a notification.
  | { kind: "opening"; updates?: boolean }
  | { kind: "setup" }
  | { kind: "updates" }
  | { kind: "list"; targetId?: TargetId }
  | { kind: "skill" | "unmanaged"; name: string; targetId?: TargetId }
  | { kind: "adding"; targetId?: TargetId };

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ showSettings: [] }>();

const library = useLibrary();
const { state, skills, enabledTargets, unmanagedSkills, installs } = library;
const place = shallowRef<Place>({ kind: "opening" });
// What Add Skills starts from. It stays open, even if the user goes elsewhere,
// until they add something or go back.
const adding = shallowRef<{ repository?: string; review?: InstallJob }>();
const addPageKey = shallowRef(0);
const root = useTemplateRef("root");
const failure = useTemplateRef("failure");
const shelf = useTemplateRef("shelf");
const updates = useTemplateRef("updates");
const page = useTemplateRef("page");
const addPage = useTemplateRef("addPage");

// A first launch starts with setup. The user leaves it by finishing or
// skipping, not because their first choice made it look finished.
watch(
  state,
  ({ view }) => {
    if (view !== "loaded" || place.value.kind !== "opening") return;
    if (!skills.value.length && !enabledTargets.value.length)
      place.value = { kind: "setup" };
    else place.value = { kind: place.value.updates ? "updates" : "list" };
  },
  { immediate: true }
);

const shownTargetId = computed(() =>
  "targetId" in place.value ? place.value.targetId : undefined
);
const target = computed(() =>
  enabledTargets.value.find(({ id }) => id === shownTargetId.value)
);
const from = computed(() => target.value?.name ?? "All Skills");
const skill = computed(() => {
  const { value } = place;
  return value.kind === "skill"
    ? skills.value.find(({ name }) => name === value.name)
    : undefined;
});
const found = computed(() => {
  const { value } = place;
  return value.kind === "unmanaged"
    ? unmanagedSkills.value.filter(({ name }) => name === value.name)
    : [];
});
const browsing = computed(
  () => place.value.kind !== "opening" && place.value.kind !== "setup"
);
watchEffect(() => {
  library.listShown.value = place.value.kind === "list";
  library.updatesShown.value = place.value.kind === "updates";
});

function scroller() {
  return root.value?.closest("main");
}

// Leaving the list for a page remembers where the user was in it.
let listPosition = 0;
async function go(next: Place, top = 0) {
  if (place.value.kind === "list") listPosition = scroller()?.scrollTop ?? 0;
  place.value = next;
  await nextTick();
  const main = scroller();
  if (visible && main) main.scrollTop = top;
}

function showList(targetId?: TargetId) {
  return go({ kind: "list", targetId });
}

// Setup has nothing to update yet.
async function showUpdates() {
  const { kind } = place.value;
  if (kind === "opening") place.value = { kind, updates: true };
  else if (kind !== "setup" && kind !== "updates")
    await go({ kind: "updates" });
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
  page.value?.focusHeading();
}

async function back() {
  const { value } = place;
  if (value.kind !== "skill" && value.kind !== "unmanaged") return;
  await go({ kind: "list", targetId: value.targetId }, listPosition);
  if (visible) shelf.value?.focusSkill(value.name);
}

// A change can take away the Skill or the AI tool on screen.
watch([state, skill, found, target], () => {
  if (state.value.view !== "loaded") return;
  const { value } = place;
  if (
    (value.kind === "skill" && !skill.value) ||
    (value.kind === "unmanaged" && !found.value.length)
  )
    void back();
  else if (value.kind === "list" && value.targetId && !target.value)
    void showList();
});

async function add(repository?: string, review?: InstallJob) {
  const resuming = adding.value && !repository && !review;
  if (!resuming) {
    adding.value = { repository, review };
    addPageKey.value++;
  }
  await go({ kind: "adding", targetId: shownTargetId.value });
  if (resuming) addPage.value?.focusHeading();
}

async function leaveAdding(targetId?: TargetId) {
  adding.value = undefined;
  await showList(targetId);
  if (visible) shelf.value?.focusHeading();
}

// Every Skill just added is in this list, wherever it is on.
async function install(batch: InstallBatch, review?: InstallJob) {
  // The page can also have been used to add something else instead.
  const retried =
    review &&
    (review.batch.draft.preview === batch.draft.preview ||
      review.batch.skills.some(({ name }) =>
        batch.skills.some((added) => added.name === name)
      ));
  if (retried) installs.remove(review);
  installs.enqueue(batch);
  // The last look at the folders can finish after the user has gone elsewhere.
  if (place.value.kind === "adding") await leaveAdding();
  else adding.value = undefined;
}

// The button goes away while the Library is read again.
function retry() {
  library.retry();
  focusScreenHeading(scroller() ?? null);
}

function reviewInstall(job: InstallJob) {
  installs.acknowledge(job);
  void add(undefined, job);
}

const title = computed(() => {
  const { value } = place;
  if (value.kind === "setup") return "Set up Loadout";
  if (value.kind === "adding") return "Add Skills";
  if (value.kind === "updates") return "Updates";
  if (value.kind === "skill" || value.kind === "unmanaged") return value.name;
  return target.value?.name ?? "Library";
});

function focusHeading() {
  if (failure.value) focusScreenHeading(failure.value);
  else if (place.value.kind === "adding") addPage.value?.focusHeading();
  else if (place.value.kind === "updates") updates.value?.focusHeading();
  else if (page.value) page.value.focusHeading();
  else shelf.value?.focusHeading();
}

defineExpose({
  title,
  settingUp: computed(() => place.value.kind === "setup"),
  focusHeading,
  showUpdates,
  // Chosen again while already here, such as from a Skill's page.
  leavePage: back,
  async showAllSkills() {
    if (place.value.kind === "adding") await leaveAdding();
    else if (browsing.value) await showList();
  },
});
</script>

<template>
  <div v-show="visible" ref="root" class="library-screen">
    <p
      v-if="state.view === 'failed'"
      ref="failure"
      role="alert"
      class="error-message library-failure"
    >
      {{ state.message }}
      <button
        type="button"
        class="secondary-button small-button"
        @click="retry"
      >
        Try again
      </button>
    </p>
    <LoadingSkeleton
      v-if="state.view === 'loading'"
      shape="library"
      :visible="visible"
    />
    <SetupPage
      v-if="place.kind === 'setup'"
      ref="page"
      @find="add"
      @skip="leaveAdding()"
    />
    <!-- Hidden rather than removed, so search and open groups survive. -->
    <div
      v-show="browsing && (state.view === 'loaded' || place.kind === 'adding')"
      class="shelf"
    >
      <SideList
        v-show="state.view === 'loaded'"
        :current="place.kind === 'updates' ? 'updates' : target?.id"
        @show="showList"
        @show-updates="showUpdates"
      />
      <!-- Keeps a draft through anything that happens to the Library meanwhile. -->
      <AddSkillsPage
        v-if="adding"
        v-show="place.kind === 'adding'"
        ref="addPage"
        :key="addPageKey"
        :visible="visible && place.kind === 'adding'"
        :from="from"
        :repository="adding.repository"
        :review="adding.review"
        @install="install"
        @leave="leaveAdding(shownTargetId)"
        @show-settings="emit('showSettings')"
      />
      <div v-show="place.kind !== 'adding'" class="view">
        <p
          v-if="
            state.view === 'loaded' &&
            place.kind !== 'updates' &&
            library.problemOn('library')
          "
          role="alert"
          class="error-message"
        >
          {{ library.problemOn("library") }}
        </p>
        <SkillShelf
          v-if="place.kind !== 'opening'"
          v-show="place.kind === 'list'"
          ref="shelf"
          :visible="visible && place.kind === 'list'"
          :target="target"
          @open="open"
          @show="jump"
          @show-updates="jump('updates')"
          @add="add()"
          @review="reviewInstall"
        />
        <UpdatesPage
          v-if="place.kind !== 'opening'"
          v-show="place.kind === 'updates'"
          ref="updates"
          :visible="visible && place.kind === 'updates'"
          @show="jump"
        />
        <SkillPage
          v-if="skill"
          ref="page"
          :key="skill.name"
          :skill="skill"
          :from="from"
          @back="back"
        />
        <UnmanagedSkillPage
          v-else-if="found.length"
          ref="page"
          :found="found"
          :from="from"
          @back="back"
        />
      </div>
    </div>
  </div>
</template>
