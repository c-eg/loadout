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
import { handOffLostFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { requestedState } from "../requested-state";
import { focusScreenHeading } from "../screen-heading";
import { useLibrary } from "./library-store";
import OwnVersions from "./OwnVersions.vue";
import PendingSkillRow from "./PendingSkillRow.vue";
import SkillFilter, { type SkillFilterChoice } from "./SkillFilter.vue";
import type { InstallJob, PendingSkill } from "./skill-installs";
import {
  copyIn,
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
  add: [];
  review: [job: InstallJob];
}>();

const library = useLibrary();
const { skills, enabledTargets, unmanagedSkills, installs, busy } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const search = useTemplateRef("search");
const query = ref("");
const filter = ref<SkillFilterChoice>("all");
// An AI tool opens on its question until it has an answer or any Skills. From
// then on its list stays, even if the user turns off the last Skill.
const settled = shallowRef(false);
function askAgain() {
  settled.value = false;
  filter.value = "all";
}
watch(() => target?.id, askAgain);
// Undoing an answer brings its question back.
watch(
  () => target?.skillChoice,
  (choice) => !choice && askAgain()
);

// Installing rows stand in for their Skills until the whole batch is done.
const incomingNames = computed(
  () => new Set(installs.rows.value.map((row) => row.skill.name))
);
const shownSkills = computed(() =>
  skills.value.filter(({ name }) => !incomingNames.value.has(name))
);
const unanswered = computed(
  () => target && !target.skillChoice && !target.managedSkillCount
);
const asking = computed(
  () =>
    target && shownSkills.value.length > 0 && unanswered.value && !settled.value
);
watchEffect(() => {
  if (target && !unanswered.value) settled.value = true;
});

// Uppercasing treats both forms of Greek sigma alike, even mid-query.
const words = computed(() => query.value.trim().toUpperCase());
function matches(...fields: (string | undefined)[]) {
  return (
    !words.value ||
    fields.some((field) => field?.toUpperCase().includes(words.value))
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
const filters = computed(() => [
  { value: "all" as const, label: "All", count: shownSkills.value.length },
  {
    value: "on" as const,
    label: target ? "On" : "In use",
    count: on.value.length,
  },
  {
    value: "off" as const,
    label: target ? "Off" : "Not in use",
    count: off.value.length,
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
const listed = computed(() =>
  filtered.value.filter((skill) =>
    matches(skill.name, skill.description, skill.source.repository)
  )
);
const incoming = computed(() =>
  narrowed.value
    ? []
    : installs.rows.value.filter(
        ({ skill, job, index }) =>
          matches(skill.name, skill.description, skill.source.repository) &&
          (!target || job.batch.requests[index]!.targetIds.includes(target.id))
      )
);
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
  if (words.value) return `these ${count}`;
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
        : countShown(section.skills.length, total.length),
      action: describeAction(shown, ready.length),
      act: () => changeMany(ready),
    };
  })
);
function describeAction(shown: LibrarySkill[], ready: number) {
  // One Skill has its switch to turn it off.
  if (turningOff.value)
    return ready > 1 ? `Turn off ${describeMany(shown, ready)}…` : "";
  if (ready === 1)
    return shown.length === 1 ? "Turn it on" : "Turn on the other one";
  return ready ? `Turn on ${describeMany(shown, ready)}` : "";
}
function describeTally(total: number, inUse: number, ready: number) {
  if (!total) return "";
  if (inUse === total) return `All ${total} on`;
  if (!inUse) return ready ? "" : `None of ${total} on`;
  return `${inUse} of ${total} on`;
}
function countShown(shown: number, total: number) {
  if (!total) return "";
  return `${narrowed.value ? `${shown} of ` : ""}${countLabel(total, "Skill")}`;
}

const unmanagedRows = computed(() => {
  const byName = new Map<string, UnmanagedSkill[]>();
  for (const skill of narrowed.value ? [] : unmanagedSkills.value) {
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

const sharing = computed(() => {
  if (!target) return "";
  const readers = (target.alsoReadBy ?? []).filter(({ id }) =>
    library.targets.value.some((other) => other.id === id && other.detected)
  );
  if (readers.length) return `${namesOf(readers)} can use these too.`;
  const lender = enabledTargets.value.find((other) =>
    other.alsoReadBy?.some(({ id }) => id === target.id)
  );
  return lender
    ? `${target.name} can also use the Skills you turn on for ${lender.name}.`
    : "";
});
// Several repositories have something to change, so offer them together,
// unless the user chose between repositories.
const everything = computed(() => {
  const ready = changeable(listed.value);
  if (new Set(ready.map(repositoryKey)).size < 2) return undefined;
  if (!turningOff.value && target?.skillChoice?.kind === "repositories")
    return undefined;
  const what = `${describeMany(listed.value, ready.length)} Skills`;
  return {
    label: turningOff.value ? `Turn off ${what}…` : `Turn on ${what}`,
    act: () => changeMany(ready),
  };
});
const ownVersions = computed(() =>
  target ? library.ownVersionsIn(target) : []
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
watch([listed, sections, asking, ownVersions, everything], () => {
  const focused = document.activeElement;
  const row = focused?.closest(".skill-row");
  const next = row?.nextElementSibling;
  void handOffLostFocus(root.value, () => {
    if (!visible) return;
    const nextRow = next?.isConnected ? next : undefined;
    const control = nextRow?.querySelector<HTMLElement>("button, input");
    if (control) control.focus();
    else focusHeading();
  });
});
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
defineExpose({ focusHeading, focusSkill, askAgain });

const idPrefix = useId();
</script>

<template>
  <div ref="root" class="shelf-view">
    <header class="view-head">
      <h1 ref="heading">
        <TargetIcon v-if="target" :id="target.id" />
        <span>{{ target?.name ?? "All Skills" }}</span>
      </h1>
      <select
        class="jump"
        aria-label="Show Skills for"
        :value="target?.id ?? ''"
        @change="
          emit(
            'show',
            (($event.target as HTMLSelectElement).value as Target['id']) ||
              undefined
          )
        "
      >
        <option value="">All Skills</option>
        <option v-for="{ id, name } in enabledTargets" :key="id" :value="id">
          {{ name }}
        </option>
      </select>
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
      @choose="(choice) => library.chooseSkills(target!, choice)"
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
        :key="JSON.stringify(ownVersions)"
        :target="target"
        :versions="ownVersions"
        :busy="busy"
        @replace="
          (chosen) =>
            library.turnOnSkills(
              target!,
              chosen.map(({ skillName }) => skillName),
              chosen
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
        <template v-else>
          <p class="muted">Search by name, description or GitHub repository.</p>
          <button type="button" class="secondary-button" @click="clearSearch">
            Clear search
          </button>
        </template>
      </div>
      <div v-else-if="!skills.length && !incoming.length" class="nothing">
        <h2>Your Library is empty</h2>
        <p class="muted">
          Add Skills from GitHub, then choose which AI tools use them.
        </p>
        <button type="button" class="primary-button" @click="emit('add')">
          Add Skills
        </button>
      </div>
    </template>
  </div>
</template>
