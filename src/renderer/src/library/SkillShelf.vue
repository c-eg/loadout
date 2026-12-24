<script setup lang="ts">
import {
  computed,
  onUnmounted,
  reactive,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
  watchEffect,
} from "vue";
import type {
  LibrarySkill,
  Target,
  UnmanagedSkill,
} from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { countLabel } from "../count-label";
import { handOffRowFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { requestedState } from "../requested-state";
import { focusScreenHeading } from "../screen-heading";
import JumpSelect from "./JumpSelect.vue";
import { useLibrary } from "./library-store";
import OwnVersions from "./OwnVersions.vue";
import PendingSkillRow from "./PendingSkillRow.vue";
import ResolveEdits from "./ResolveEdits.vue";
import SkillFilter, { type SkillFilterChoice } from "./SkillFilter.vue";
import type { InstallJob, PendingSkill } from "./skill-installs";
import {
  copyIn,
  countOn,
  describeFolderSharing,
  isInUse,
  isOn,
  namesOf,
  statusEverywhere,
  statusIn,
  type PlaceStatus,
} from "./skill-places";
import { repositoryKey, repositorySections } from "./skill-sections";
import SkillLink from "./SkillLink.vue";
import SkillQuestion from "./SkillQuestion.vue";

const { target, visible } = defineProps<{
  // The AI tool whose Skills to show. Every Skill without one.
  target?: Target;
  visible: boolean;
}>();
const emit = defineEmits<{
  open: [skill: { kind: "skill" | "unmanaged"; name: string }];
  show: [targetId: Target["id"] | undefined];
  showUpdates: [];
  add: [];
  review: [job: InstallJob];
}>();

const library = useLibrary();
const { skills, enabledTargets, unmanagedSkills, installs, busy } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const jump = useTemplateRef("jump");
const search = useTemplateRef("search");
const query = ref("");
const filter = ref<SkillFilterChoice>("all");
watch(
  () => target?.id,
  () => {
    filter.value = "all";
  }
);

// Installing rows stand in for their Skills until the whole batch is done.
const incomingNames = computed(
  () => new Set(installs.rows.value.map((row) => row.skill.name))
);
const shownSkills = computed(() =>
  skills.value.filter(({ name }) => !incomingNames.value.has(name))
);
const asking = computed(
  () =>
    target &&
    shownSkills.value.length > 0 &&
    !countOn(skills.value, target) &&
    !library.pickedByHand.value.has(target.id)
);
// Its list stays, even if the user goes on to turn off the last one.
watch(
  [() => target, skills],
  ([shown, some]) =>
    shown && countOn(some, shown) && library.pickByHand(shown.id),
  { immediate: true }
);

// Uppercasing treats both forms of Greek sigma alike, even mid-query.
const words = computed(() => query.value.trim().toUpperCase());
function matches(...fields: (string | undefined)[]) {
  return (
    !words.value ||
    fields.some((field) => field?.toUpperCase().includes(words.value))
  );
}
function matching(some: LibrarySkill[]) {
  return some.filter(({ name, description, source }) =>
    matches(name, description, source.repository)
  );
}

const on = computed(() =>
  shownSkills.value.filter((skill) =>
    target ? isOn(skill, target) : isInUse(skill)
  )
);
const off = computed(() =>
  shownSkills.value.filter((skill) => !on.value.includes(skill))
);
const filtered = computed(
  () => ({ all: shownSkills, on, off })[filter.value].value
);
// A search counts here too, which shows when the filter hides a match. That can
// be a Skill that is still arriving, or one added outside Loadout.
const filters = computed(() => [
  {
    value: "all" as const,
    label: "All",
    count:
      matching(shownSkills.value).length +
      (words.value ? incomingHere.value.length + outside.value.length : 0),
  },
  {
    value: "on" as const,
    label: target ? "On" : "In use",
    count: matching(on.value).length,
  },
  {
    value: "off" as const,
    label: target ? "Off" : "Not in use",
    count: matching(off.value).length,
  },
]);
const filterLabel = computed(
  () => filters.value.find(({ value }) => value === filter.value)!.label
);
const narrowed = computed(() => filter.value !== "all");
// The last one can leave the list the user is looking at.
watch(filtered, (some) => {
  if (!some.length) filter.value = "all";
});
const listed = computed(() => matching(filtered.value));
const incomingHere = computed(() =>
  installs.rows.value.filter(
    ({ skill, job, index }) =>
      matches(skill.name, skill.description, skill.source.repository) &&
      (!target || job.batch.requests[index]!.targetIds.includes(target.id))
  )
);
const incoming = computed(() => (narrowed.value ? [] : incomingHere.value));
const firstIncoming = computed(() => {
  const first = new Map<InstallJob, PendingSkill>();
  for (const row of incoming.value)
    if (!first.has(row.job)) first.set(row.job, row);
  return first;
});

// The buttons for many Skills act on what the list shows, so a filter or a
// search narrows them too. Looking at what's on, there's only turning it off.
const turningOff = computed(() => filter.value === "on");
function changeable(some: LibrarySkill[]) {
  if (!target) return [];
  // Edited copies stay, and those with their own version need an answer each.
  return some.filter((skill) =>
    turningOff.value
      ? copyIn(skill, target) === "synced"
      : !isOn(skill, target) && !library.hasOwnVersion(skill.name, target)
  );
}
function describeMany(shown: LibrarySkill[], count: number) {
  if (words.value && count > 1) return `these ${count}`;
  if (count === shown.length) return `all ${count}`;
  const rest = target && shown.some((skill) => isOn(skill, target));
  return rest && !turningOff.value ? `the other ${count}` : `${count}`;
}
function changeMany(some: LibrarySkill[]) {
  if (!target || busy.value) return;
  const skillNames = some.map(({ name }) => name);
  if (turningOff.value)
    library.ask({ kind: "turn-off-skills", target, skillNames });
  else library.turnOnSkills(target, skillNames);
}

const sections = computed(() =>
  repositorySections([...listed.value, ...incoming.value]).map((section) => {
    const inRepository = (skill: LibrarySkill) =>
      repositoryKey(skill) === section.key;
    const total = shownSkills.value.filter(inRepository);
    const inUse = total.filter((skill) => on.value.includes(skill)).length;
    const shown = listed.value.filter(inRepository);
    const ready = changeable(shown);
    return {
      ...section,
      tally: target
        ? describeTally(total.length, inUse, ready.length)
        : countShown(shown.length, total.length),
      action: describeAction(shown, ready.length),
      act: () => changeMany(ready),
    };
  })
);
function describeAction(shown: LibrarySkill[], ready: number) {
  // One Skill has its switch to turn it off.
  if (turningOff.value)
    return ready > 1 ? `Turn off ${describeMany(shown, ready)}…` : "";
  if (ready === 1 && shown.length === 1) return "Turn it on";
  if (ready === 1 && target && shown.some((skill) => isOn(skill, target)))
    return "Turn on the other one";
  return ready ? `Turn on ${describeMany(shown, ready)}` : "";
}
function describeTally(total: number, inUse: number, ready: number) {
  if (!total) return "";
  if (inUse === total) return `All ${total} on`;
  if (!inUse) return ready === total ? "" : `None of ${total} on`;
  return `${inUse} of ${total} on`;
}
function countShown(shown: number, total: number) {
  if (!total) return "";
  return `${looking.value ? `${shown} of ` : ""}${countLabel(total, "Skill")}`;
}

const outside = computed(() => {
  const byName = new Map<string, UnmanagedSkill[]>();
  for (const skill of unmanagedSkills.value) {
    if (target && skill.target.id !== target.id) continue;
    if (!matches(skill.name, skill.description, skill.target.name)) continue;
    byName.set(skill.name, [...(byName.get(skill.name) ?? []), skill]);
  }
  return [...byName]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, found]) => ({
      name,
      description: found.find((skill) => skill.description)?.description,
      places: namesOf(found.map((skill) => skill.target)),
    }));
});
const unmanagedRows = computed(() => (narrowed.value ? [] : outside.value));

// An AI tool with several repositories starts as an overview of them. Looking
// for something opens them all. Closing one then lasts only as long as that.
const toggled = reactive(new Map<string, boolean>());
const looking = computed(() => !!words.value || narrowed.value);
const placeKey = (key: string) =>
  JSON.stringify([target?.id, filter.value, words.value, key]);
function isExpanded(key: string) {
  return (
    toggled.get(placeKey(key)) ??
    (looking.value || !target || sections.value.length === 1)
  );
}
function toggleSection(key: string) {
  toggled.set(placeKey(key), !isExpanded(key));
}
// Reveal what the user just asked Loadout to add.
watch(incomingNames, (_, previous) => {
  const added = installs.rows.value.filter(
    ({ skill }) => !previous.has(skill.name)
  );
  if (!added.length) return;
  query.value = "";
  filter.value = "all";
  for (const row of added) toggled.set(placeKey(repositoryKey(row)), true);
});

const sharing = computed(() =>
  target
    ? describeFolderSharing(target, enabledTargets.value, library.targets.value)
    : ""
);
// Several repositories have something to change, so offer them together.
const everything = computed(() => {
  const ready = changeable(listed.value);
  if (new Set(ready.map(repositoryKey)).size < 2) return undefined;
  const what = `${describeMany(listed.value, ready.length)} Skills`;
  return {
    label: turningOff.value ? `Turn off ${what}…` : `Turn on ${what}`,
    act: () => changeMany(ready),
  };
});
const ownVersions = computed(() =>
  target ? library.ownVersionsIn(target) : []
);
// An answer is about their files and the Library version that replaces them.
const ownVersionsKey = computed(() =>
  JSON.stringify([
    target?.id,
    ...ownVersions.value.map(({ skillName, version }) => [
      skillName,
      version,
      skills.value.find(({ name }) => name === skillName)?.source.commitSha,
    ]),
  ])
);

function statusOf(skill: LibrarySkill): PlaceStatus | undefined {
  return target
    ? statusIn(
        skill,
        target,
        enabledTargets.value,
        library.hasOwnVersion(skill.name, target)
      )
    : statusEverywhere(skill, enabledTargets.value);
}

function toggleSkill(skill: LibrarySkill, event: Event) {
  if (!target) return;
  const active = requestedState(event, isOn(skill, target));
  if (!busy.value) library.setSkillActive(skill, target, { active });
}

const announceResults = useAnnouncement();
let searchTimer: number | undefined;
function resultCount() {
  const count =
    listed.value.length + incoming.value.length + unmanagedRows.value.length;
  if (!count) return "No matching Skills.";
  return `${countLabel(count, "Skill")} shown.`;
}
function cancelResults() {
  window.clearTimeout(searchTimer);
  announceResults();
}
onUnmounted(cancelResults);
watch(
  () => visible,
  (shown) => !shown && cancelResults()
);
watch(query, () => {
  if (!visible) return;
  cancelResults();
  searchTimer = window.setTimeout(() => announceResults(resultCount), 300);
});
watch(filter, () => visible && announceResults(resultCount));

function clearSearch() {
  query.value = "";
  search.value?.focus();
}
function searchEverySkill() {
  filter.value = "all";
  search.value?.focus();
}

// A switch, a button or a whole row can go away once its change lands.
watch([listed, sections, asking, ownVersions, everything], () =>
  handOffRowFocus(root.value, ".skill-row", () => visible, focusHeading)
);
function focusHeading() {
  focusScreenHeading(heading.value);
}
function focusSkill(name: string) {
  const row = [
    ...(root.value?.querySelectorAll<HTMLElement>("[data-skill]") ?? []),
  ].find((item) => item.dataset.skill === name);
  const button = row?.querySelector<HTMLElement>("button");
  if (button) button.focus();
  else focusHeading();
}
defineExpose({
  focusHeading,
  focusSkill,
  focusJump: () => jump.value?.focus(),
});

const idPrefix = useId();
</script>

<template>
  <div ref="root" class="shelf-view">
    <header class="view-head">
      <h1 ref="heading">
        <TargetIcon v-if="target" :id="target.id" />
        <span>{{ target?.name ?? "All Skills" }}</span>
      </h1>
      <JumpSelect
        ref="jump"
        :current="target?.id"
        @show="(id) => emit('show', id)"
        @show-updates="emit('showUpdates')"
      />
      <div v-if="!asking && skills.length" class="search-field">
        <OutlineIcon name="search" />
        <input
          ref="search"
          v-model="query"
          type="search"
          aria-label="Search your Skills"
          placeholder="Search"
        />
        <button
          v-if="query"
          type="button"
          class="icon-button"
          aria-label="Clear search"
          @click="clearSearch"
        >
          <OutlineIcon name="close" />
        </button>
      </div>
      <button
        v-if="!asking && (skills.length || incoming.length)"
        type="button"
        class="primary-button add-button"
        @click="emit('add')"
      >
        Add Skills
      </button>
    </header>

    <SkillQuestion
      v-if="target && asking"
      :key="target.id"
      :target="target"
      :skills="shownSkills"
      :busy="busy"
      @turn-on="
        (skillNames, asking) =>
          library.turnOnSkills(target!, skillNames, { asking })
      "
      @pick="library.pickByHand(target.id)"
    />
    <template v-else>
      <div v-if="shownSkills.length" class="list-tools">
        <SkillFilter v-model="filter" :options="filters" />
        <button
          v-if="everything"
          type="button"
          class="secondary-button"
          :aria-disabled="busy || undefined"
          @click="everything.act"
        >
          {{ everything.label }}
        </button>
      </div>
      <p v-if="sharing && shownSkills.length" class="list-note muted">
        {{ sharing }}
      </p>
      <OwnVersions
        v-if="target && ownVersions.length"
        :key="ownVersionsKey"
        :target="target"
        :versions="ownVersions"
        :busy="busy"
        @replace="
          (chosen) =>
            library.turnOnSkills(
              target!,
              chosen.map(({ skillName }) => skillName),
              { replacing: chosen }
            )
        "
        @done="library.keepOwnVersions(target)"
      />

      <section
        v-for="section in sections"
        :key="section.key"
        class="band-group"
        :aria-label="section.label"
      >
        <div class="band">
          <h2>
            <button
              type="button"
              class="band-name"
              :aria-expanded="isExpanded(section.key)"
              @click="toggleSection(section.key)"
            >
              <OutlineIcon name="chevron-right" class="disclosure-icon" />
              <span>{{ section.label }}</span>
            </button>
          </h2>
          <span v-if="section.tally" class="band-tally">{{
            section.tally
          }}</span>
          <button
            v-if="section.action"
            type="button"
            class="secondary-button small-button"
            :aria-label="`${section.action} from ${section.label}`"
            :aria-disabled="busy || undefined"
            @click="section.act"
          >
            {{ section.action }}
          </button>
        </div>
        <ul v-if="isExpanded(section.key)" :aria-label="section.label">
          <template
            v-for="row in section.skills"
            :key="'job' in row ? row.skill.name : row.name"
          >
            <PendingSkillRow
              v-if="'job' in row"
              :row="row"
              :first="firstIncoming.get(row.job) === row"
              :busy="busy"
              @review="emit('review', $event)"
              @dismiss="installs.remove"
            />
            <li
              v-else
              class="skill-row"
              :aria-label="row.name"
              :data-skill="row.name"
            >
              <SkillLink
                :name="row.name"
                :description="row.description"
                :status="statusOf(row)"
                :status-id="`${idPrefix}-${row.name}`"
                :chevron="!target"
                @open="emit('open', { kind: 'skill', name: row.name })"
              />
              <ResolveEdits v-if="target" :skill="row" :target="target" />
              <input
                v-if="target"
                type="checkbox"
                role="switch"
                class="switch"
                :aria-label="`${row.name} in ${target.name}`"
                :aria-describedby="
                  statusOf(row) ? `${idPrefix}-${row.name}` : undefined
                "
                :checked="isOn(row, target)"
                :aria-disabled="busy || undefined"
                @change="toggleSkill(row, $event)"
              />
            </li>
          </template>
        </ul>
      </section>

      <section
        v-if="unmanagedRows.length"
        class="band-group"
        aria-label="Added outside Loadout"
      >
        <div class="band">
          <h2>
            <button
              type="button"
              class="band-name"
              :aria-expanded="isExpanded('unmanaged')"
              @click="toggleSection('unmanaged')"
            >
              <OutlineIcon name="chevron-right" class="disclosure-icon" />
              <span>Added outside Loadout</span>
            </button>
          </h2>
          <span class="band-tally">{{
            countLabel(unmanagedRows.length, "Skill")
          }}</span>
        </div>
        <ul v-if="isExpanded('unmanaged')" aria-label="Added outside Loadout">
          <li
            v-for="{ name, description, places } in unmanagedRows"
            :key="name"
            class="skill-row"
            :aria-label="`${name}, added outside Loadout`"
            :data-skill="name"
          >
            <SkillLink
              :name="name"
              :description="description"
              :status="target ? undefined : { text: places }"
              chevron
              @open="emit('open', { kind: 'unmanaged', name })"
            />
          </li>
        </ul>
      </section>

      <div
        v-if="!sections.length && !unmanagedRows.length && query.trim()"
        class="nothing"
      >
        <h2>No Skills match “{{ query.trim() }}”</h2>
        <template v-if="narrowed">
          <p class="muted">
            This only looked at Skills that are {{ filterLabel.toLowerCase() }}.
          </p>
          <button
            type="button"
            class="secondary-button"
            @click="searchEverySkill"
          >
            Search every Skill
          </button>
        </template>
        <button
          v-else
          type="button"
          class="secondary-button"
          @click="clearSearch"
        >
          Clear search
        </button>
      </div>
      <div v-else-if="!skills.length && !incoming.length" class="nothing">
        <h2>Your Library is empty</h2>
        <button type="button" class="primary-button" @click="emit('add')">
          Add Skills
        </button>
      </div>
    </template>
  </div>
</template>
