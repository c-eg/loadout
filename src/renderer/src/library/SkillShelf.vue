<script setup lang="ts">
import {
  computed,
  onUnmounted,
  reactive,
  ref,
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
import { focusScreenHeading } from "../screen-heading";
import { useLibrary } from "./library-store";
import OwnVersions from "./OwnVersions.vue";
import PendingSkillRow from "./PendingSkillRow.vue";
import type { InstallJob, PendingSkill } from "./skill-installs";
import {
  copyIn,
  isOn,
  namesOf,
  statusEverywhere,
  statusIn,
  type PlaceStatus,
} from "./skill-places";
import { repositorySections } from "./skill-sections";
import SkillQuestion from "./SkillQuestion.vue";
import ToolMenu from "./ToolMenu.vue";

const { target, visible } = defineProps<{
  // The AI tool whose Skills to show. Every Skill without one.
  target?: Target;
  visible: boolean;
}>();
const emit = defineEmits<{
  open: [skill: { kind: "skill" | "outside"; name: string }];
  show: [targetId: Target["id"] | undefined];
  add: [];
  review: [job: InstallJob];
}>();

const library = useLibrary();
const { skills, enabledTargets, outsideSkills, installs, busy } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const search = useTemplateRef("search");
const query = ref("");
const onlyOff = ref(false);
const changingChoice = ref(false);
// Turning off the last Skill mustn't swap the user's list for the question.
const listing = ref(false);
watch(
  () => target?.id,
  () => {
    onlyOff.value = false;
    changingChoice.value = false;
    listing.value = false;
  }
);
// Undoing an answer brings its question back.
watch(
  () => target?.skillChoice,
  (choice) => !choice && askAgain()
);
function askAgain() {
  listing.value = false;
}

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
    target &&
    shownSkills.value.length > 0 &&
    (changingChoice.value || (unanswered.value && !listing.value))
);
watchEffect(() => {
  if (target && !unanswered.value) listing.value = true;
});

// Uppercasing treats both forms of Greek sigma alike, even mid-query.
const words = computed(() => query.value.trim().toUpperCase());
function matches(...fields: (string | undefined)[]) {
  return (
    !words.value ||
    fields.some((field) => field?.toUpperCase().includes(words.value))
  );
}

const off = computed(() =>
  target ? shownSkills.value.filter((skill) => !isOn(skill, target)) : []
);
const narrowed = computed(() => onlyOff.value && off.value.length > 0);
const listed = computed(() =>
  (narrowed.value ? off.value : shownSkills.value).filter((skill) =>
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

function hasOwnVersion(skill: LibrarySkill, { id }: Target) {
  return outsideSkills.value.some(
    (other) => other.target.id === id && other.name === skill.name
  );
}
// Those with their own version need a separate answer.
function readyToTurnOn(some: LibrarySkill[]) {
  return target
    ? some.filter(
        (skill) => !copyIn(skill, target) && !hasOwnVersion(skill, target)
      )
    : [];
}

const sections = computed(() =>
  repositorySections([...listed.value, ...incoming.value]).map((section) => {
    const { label } = section;
    const total = shownSkills.value.filter(
      (skill) => skill.source.repository.toLowerCase() === section.key
    );
    const on = target ? total.filter((skill) => isOn(skill, target)).length : 0;
    // A search can hide some of what the button would turn on.
    const ready = words.value ? [] : readyToTurnOn(total);
    return {
      ...section,
      tally: describeTally(total.length, on, ready.length),
      action: describeAction(on, ready.length),
      turnOn: () =>
        target &&
        library.turnOnSkills(
          target,
          ready.map(({ name }) => name)
        ),
      label,
    };
  })
);
function describeAction(on: number, ready: number) {
  if (ready === 1) return on ? "Turn on the other one" : "Turn it on";
  return ready ? `Turn on ${on ? "the other" : "all"} ${ready}` : "";
}
function describeTally(total: number, on: number, ready: number) {
  if (!total) return "";
  if (!target) return countLabel(total, "Skill");
  if (on === total) return `All ${total} on`;
  if (!on) return ready ? "" : `None of ${total} on`;
  return `${on} of ${total} on`;
}

const outsideRows = computed(() => {
  const byName = new Map<string, UnmanagedSkill[]>();
  for (const skill of narrowed.value ? [] : outsideSkills.value) {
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

// An AI tool with several repositories starts as an overview of them.
const toggled = reactive(new Map<string, boolean>());
const placeKey = (key: string) => `${target?.id ?? ""}|${key}`;
function isExpanded(key: string) {
  if (words.value || narrowed.value) return true;
  return toggled.get(placeKey(key)) ?? (!target || sections.value.length === 1);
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
  onlyOff.value = false;
  for (const { skill } of added)
    toggled.set(placeKey(skill.source.repository.toLowerCase()), true);
});

const summary = computed(() => {
  if (!target) return "";
  const total = shownSkills.value.length;
  const on = total - off.value.length;
  if (total === 1)
    return on ? "Your only Skill is on." : "Your only Skill is off.";
  if (!on) return `None of your ${total} Skills are on yet.`;
  return on === total
    ? `All ${total} Skills on.`
    : `${on} of ${total} Skills on.`;
});
const showOffLabel = computed(() => {
  if (!off.value.length || off.value.length === shownSkills.value.length)
    return "";
  if (narrowed.value) return "Show every Skill";
  return off.value.length === 1
    ? "Show the one that’s off"
    : `Show the ${off.value.length} that are off`;
});
const rule = computed(() => {
  const choice = target?.skillChoice;
  if (choice?.kind === "every") return "New Skills turn on here too.";
  if (choice?.kind !== "repositories")
    return "New Skills stay off until you turn them on.";
  const { repositories } = choice;
  const sources =
    repositories.length > 3
      ? `${repositories.length} repositories`
      : new Intl.ListFormat("en", { type: "conjunction" }).format(repositories);
  return `New Skills from ${sources} turn on here too.`;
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
// Several repositories have something to turn on, so offer them together.
const everything = computed(() => {
  const ready = readyToTurnOn(shownSkills.value);
  const repositories = new Set(
    ready.map((skill) => skill.source.repository.toLowerCase())
  );
  if (repositories.size < 2 || words.value) return "";
  const kind = target?.skillChoice?.kind;
  if (kind === "every" || kind === "repositories") return "";
  const all = ready.length === shownSkills.value.length;
  return `Turn on ${all ? "all" : "the other"} ${ready.length} Skills`;
});
function turnOnEverything() {
  if (target && !busy.value)
    library.turnOnSkills(
      target,
      readyToTurnOn(shownSkills.value).map(({ name }) => name)
    );
}
const ownVersions = computed(() => {
  const waiting = library.ownVersions.value;
  if (!target || waiting?.targetId !== target.id) return [];
  return waiting.skillNames.filter((name) =>
    outsideSkills.value.some(
      (skill) => skill.name === name && skill.target.id === target.id
    )
  );
});

function statusOf(skill: LibrarySkill): PlaceStatus | undefined {
  return target
    ? statusIn(
        skill,
        target,
        enabledTargets.value,
        hasOwnVersion(skill, target)
      )
    : statusEverywhere(skill, enabledTargets.value);
}

function toggleSkill(skill: LibrarySkill, event: Event) {
  if (!target) return;
  const toggle = event.target as HTMLInputElement;
  const active = toggle.checked;
  toggle.checked = isOn(skill, target);
  if (busy.value) return;
  if (active && copyIn(skill, target) === "missing")
    library.restoreCopies(skill, [target], false);
  else library.setSkillActive(skill, target, { active });
}

const announceResults = useAnnouncement();
let searchTimer: number | undefined;
function resultCount() {
  const count =
    listed.value.length + incoming.value.length + outsideRows.value.length;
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
watch(narrowed, () => visible && announceResults(resultCount));

function clearSearch() {
  query.value = "";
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
      <ToolMenu
        v-if="target"
        :key="target.id"
        :target="target"
        :busy="busy"
        :has-more="off.length > 0"
        @open-folder="library.openTargetFolder(target)"
        @turn-on-every="
          library.turnOnSkills(
            target,
            off
              .filter((skill) => !copyIn(skill, target!))
              .map(({ name }) => name)
          )
        "
        @turn-off-every="library.ask({ kind: 'turn-off-every-skill', target })"
        @stop-managing="library.setTargetEnabled(target, false)"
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
      :key="`${target.id}/${changingChoice}`"
      :target="target"
      :skills="shownSkills"
      :busy="busy"
      :changing="changingChoice"
      @choose="
        (choice) => {
          changingChoice = false;
          library.chooseSkills(target!, choice);
        }
      "
      @cancel="changingChoice = false"
    />
    <template v-else>
      <div v-if="target && shownSkills.length" class="view-summary muted">
        <p>
          {{ summary }}
          <button
            v-if="showOffLabel"
            type="button"
            class="link-button"
            @click="onlyOff = !narrowed"
          >
            {{ showOffLabel }}
          </button>
        </p>
        <p>
          {{ rule }}
          <button
            type="button"
            class="link-button"
            aria-label="Change which Skills this AI tool gets"
            @click="changingChoice = true"
          >
            Change
          </button>
        </p>
        <p v-if="sharing">{{ sharing }}</p>
      </div>
      <button
        v-if="everything"
        type="button"
        class="secondary-button everything"
        :aria-disabled="busy || undefined"
        @click="turnOnEverything"
      >
        {{ everything }}
      </button>
      <OwnVersions
        v-if="target && ownVersions.length"
        :key="ownVersions.join('/')"
        :target="target"
        :skill-names="ownVersions"
        :busy="busy"
        @replace="(names) => library.turnOnSkills(target!, names, true)"
        @done="library.ownVersions.value = undefined"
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
            @click="!busy && section.turnOn()"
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
              <button
                type="button"
                class="skill-open"
                :aria-labelledby="`${idPrefix}-${row.name}`"
                :aria-describedby="`${idPrefix}-${row.name}-about`"
                @click="emit('open', { kind: 'skill', name: row.name })"
              >
                <span class="skill-words">
                  <b :id="`${idPrefix}-${row.name}`">{{ row.name }}</b>
                  <span
                    :id="`${idPrefix}-${row.name}-about`"
                    class="skill-about"
                    >{{ row.description }}</span
                  >
                </span>
                <span
                  v-if="statusOf(row)"
                  :id="`${idPrefix}-${row.name}-status`"
                  class="skill-status"
                  :data-tone="statusOf(row)?.tone"
                  >{{ statusOf(row)?.text }}</span
                >
                <OutlineIcon v-if="!target" name="chevron-right" />
              </button>
              <input
                v-if="target"
                type="checkbox"
                role="switch"
                class="switch"
                :aria-label="`${row.name} in ${target.name}`"
                :aria-describedby="
                  statusOf(row) ? `${idPrefix}-${row.name}-status` : undefined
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
        v-if="outsideRows.length"
        class="band-group"
        aria-label="Added outside Loadout"
      >
        <div class="band">
          <h2>
            <button
              type="button"
              class="band-name"
              :aria-expanded="isExpanded('outside')"
              @click="toggleSection('outside')"
            >
              <OutlineIcon name="chevron-right" class="disclosure-icon" />
              <span>Added outside Loadout</span>
            </button>
          </h2>
          <span class="band-tally">{{
            countLabel(outsideRows.length, "Skill")
          }}</span>
        </div>
        <ul v-if="isExpanded('outside')" aria-label="Added outside Loadout">
          <li
            v-for="{ name, description, places } in outsideRows"
            :key="name"
            class="skill-row"
            :aria-label="`${name}, added outside Loadout`"
            :data-skill="name"
          >
            <button
              type="button"
              class="skill-open"
              @click="emit('open', { kind: 'outside', name })"
            >
              <span class="skill-words">
                <b>{{ name }}</b>
                <span v-if="description" class="skill-about">{{
                  description
                }}</span>
              </span>
              <span v-if="!target" class="skill-status">{{ places }}</span>
              <OutlineIcon name="chevron-right" />
            </button>
          </li>
        </ul>
      </section>

      <div
        v-if="!sections.length && !outsideRows.length && query.trim()"
        class="nothing"
      >
        <h2>No Skills match “{{ query.trim() }}”</h2>
        <p class="muted">Search by name, description or GitHub repository.</p>
        <button type="button" class="secondary-button" @click="clearSearch">
          Clear search
        </button>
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
