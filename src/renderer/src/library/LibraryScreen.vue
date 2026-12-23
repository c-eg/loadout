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
import { useLibrary } from "./library-store";
import OutsideSkillPage from "./OutsideSkillPage.vue";
import SideList from "./SideList.vue";
import type { InstallBatch, InstallJob } from "./skill-installs";
import SkillPage from "./SkillPage.vue";
import SkillShelf from "./SkillShelf.vue";

type TargetId = Target["id"];
type Place =
  | { kind: "opening" }
  | { kind: "setup" }
  | { kind: "list"; targetId?: TargetId }
  | { kind: "skill" | "outside"; name: string; targetId?: TargetId }
  | {
      kind: "adding";
      targetId?: TargetId;
      repository?: string;
      review?: InstallJob;
    };

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ showSettings: []; showUpdates: [] }>();

const library = useLibrary();
const { state, skills, enabledTargets, outsideSkills, installs } = library;
const place = shallowRef<Place>({ kind: "opening" });
const root = useTemplateRef("root");
const failure = useTemplateRef("failure");
const shelf = useTemplateRef("shelf");
const page = useTemplateRef("page");

// A first launch starts with setup. The user leaves it by finishing or
// skipping, not because their first choice made it look finished.
watch(
  state,
  ({ view }) => {
    if (view !== "loaded" || place.value.kind !== "opening") return;
    const fresh = !skills.value.length && !enabledTargets.value.length;
    place.value = { kind: fresh ? "setup" : "list" };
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
  return value.kind === "outside"
    ? outsideSkills.value.filter(({ name }) => name === value.name)
    : [];
});
const browsing = computed(() =>
  ["list", "skill", "outside"].includes(place.value.kind)
);
watchEffect(() => {
  library.listShown.value = place.value.kind === "list";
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

async function open(chosen: { kind: "skill" | "outside"; name: string }) {
  await go({ ...chosen, targetId: shownTargetId.value });
  page.value?.focusHeading();
}

async function back() {
  const { value } = place;
  if (value.kind !== "skill" && value.kind !== "outside") return;
  await go({ kind: "list", targetId: value.targetId }, listPosition);
  if (visible) shelf.value?.focusSkill(value.name);
}

// A change can take away the Skill or the AI tool on screen.
watch([state, skill, found, target], () => {
  if (state.value.view !== "loaded") return;
  const { value } = place;
  if (
    (value.kind === "skill" && !skill.value) ||
    (value.kind === "outside" && !found.value.length)
  )
    void back();
  else if (value.kind === "list" && value.targetId && !target.value)
    void showList();
});

function add(repository?: string, review?: InstallJob) {
  const targetId = shownTargetId.value;
  void go({ kind: "adding", targetId, repository, review });
}

async function leaveAdding(targetId?: TargetId) {
  await showList(targetId);
  if (visible) shelf.value?.focusHeading();
}

// Every Skill just added is in this list, wherever it is on.
async function install(batch: InstallBatch, review?: InstallJob) {
  if (review) installs.remove(review);
  installs.enqueue(batch);
  await leaveAdding();
}

function reviewInstall(job: InstallJob) {
  installs.acknowledge(job);
  add(undefined, job);
}

const title = computed(() => {
  const { value } = place;
  if (value.kind === "setup") return "Set up Loadout";
  if (value.kind === "adding") return "Add Skills";
  if (value.kind === "skill" || value.kind === "outside") return value.name;
  return target.value?.name ?? "Library";
});

function focusHeading() {
  if (failure.value) focusScreenHeading(failure.value);
  else if (page.value) page.value.focusHeading();
  else shelf.value?.focusHeading();
}

defineExpose({
  title,
  settingUp: computed(() => place.value.kind === "setup"),
  focusHeading,
  async showTarget(targetId: TargetId) {
    await showList(targetId);
    shelf.value?.askAgain();
    focusHeading();
  },
  // Chosen again while already here, such as from a Skill's page.
  leavePage: back,
  showAllSkills() {
    if (browsing.value || place.value.kind === "adding") void showList();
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
        @click="library.retry"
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
    <!-- Keep a draft through anything that happens to the Library meanwhile. -->
    <AddSkillsPage
      v-else-if="place.kind === 'adding'"
      ref="page"
      :visible="visible"
      :from="from"
      :repository="place.repository"
      :review="place.review"
      @install="install"
      @leave="leaveAdding(place.targetId)"
      @show-settings="emit('showSettings')"
    />
    <!-- Hidden rather than removed, so search and open groups survive. -->
    <div v-show="browsing && state.view === 'loaded'" class="shelf">
      <SideList
        :current="target?.id"
        @show="showList"
        @manage="emit('showSettings')"
      />
      <div class="view">
        <p
          v-if="state.view === 'loaded' && library.problemOn('library')"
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
          @show="showList"
          @add="add()"
          @review="reviewInstall"
        />
        <SkillPage
          v-if="skill"
          ref="page"
          :key="skill.name"
          :skill="skill"
          :from="from"
          @back="back"
          @show-updates="emit('showUpdates')"
        />
        <OutsideSkillPage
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
