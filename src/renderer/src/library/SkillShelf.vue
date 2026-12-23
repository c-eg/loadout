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
import { joinNames } from "../join-names";
import { requestedState } from "../requested-state";
import { focusScreenHeading } from "../screen-heading";
import { useLibrary } from "./library-store";
import OwnVersions from "./OwnVersions.vue";
import PendingSkillRow from "./PendingSkillRow.vue";
import type { InstallJob, PendingSkill } from "./skill-installs";
import {
  countOn,
  isOn,
  namesOf,
  statusEverywhere,
  statusIn,
  type PlaceStatus,
} from "./skill-places";
import { repositoryKey, repositorySections } from "./skill-sections";
import SkillLink from "./SkillLink.vue";
import SkillQuestion from "./SkillQuestion.vue";
import ToolMenu from "./ToolMenu.vue";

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
// An AI tool opens on its question until it has an answer or any Skills. From
// then on its list stays, even if the user turns off the last Skill.
type Mode =
  | { kind: "opening" }
  | { kind: "list"; onlyOff: boolean }
  | { kind: "changing-choice" };
const mode = shallowRef<Mode>({ kind: "opening" });
function askAgain() {
  mode.value = { kind: "opening" };
}
function showList(onlyOff = false) {
  mode.value = { kind: "list", onlyOff };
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
const changingChoice = computed(() => mode.value.kind === "changing-choice");
const asking = computed(
  () =>
    target &&
    shownSkills.value.length > 0 &&
    (changingChoice.value ||
      (unanswered.value && mode.value.kind === "opening"))
);
watchEffect(() => {
  if (target && !unanswered.value && mode.value.kind === "opening") showList();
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
const narrowed = computed(
  () => mode.value.kind === "list" && mode.value.onlyOff
);
watch(off, (some) => {
  if (narrowed.value && !some.length) showList();
});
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

// Those with their own version need a separate answer.
function readyToTurnOn(some: LibrarySkill[]) {
  return target
    ? some.filter(
        (skill) =>
          !isOn(skill, target) && !library.hasOwnVersion(skill.name, target)
      )
    : [];
}

const sections = computed(() =>
  repositorySections([...listed.value, ...incoming.value]).map((section) => {
    const total = shownSkills.value.filter(
      (skill) => repositoryKey(skill) === section.key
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
  JSON.stringify([target?.id, narrowed.value, words.value, key]);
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
  if (narrowed.value) showList();
  for (const row of added) toggled.set(placeKey(repositoryKey(row)), true);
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
      : joinNames(repositories);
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
// Several repositories have something to turn on, so offer them together,
// unless the user chose between repositories.
const everything = computed(() => {
  const ready = readyToTurnOn(shownSkills.value);
  if (new Set(ready.map(repositoryKey)).size < 2 || words.value) return "";
  if (target?.skillChoice?.kind === "repositories") return "";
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
        :has-any="countOn(skills, target) > 0"
        :has-more="off.length > 0"
        @open-folder="library.openTargetFolder(target)"
        @turn-on-every="
          library.turnOnSkills(
            target,
            off.map(({ name }) => name)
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
      :key="`${target.id}/${changingChoice}`"
      :target="target"
      :skills="shownSkills"
      :busy="busy"
      :changing="changingChoice"
      @choose="
        (choice) => {
          if (changingChoice) showList();
          library.chooseSkills(target!, choice);
        }
      "
      @cancel="showList()"
    />
    <template v-else>
      <div v-if="target && shownSkills.length" class="view-summary muted">
        <p>
          {{ summary }}
          <button
            v-if="showOffLabel"
            type="button"
            class="secondary-button small-button"
            @click="showList(!narrowed)"
          >
            {{ showOffLabel }}
          </button>
        </p>
        <p>
          {{ rule }}
          <button
            type="button"
            class="secondary-button small-button"
            aria-label="Change which Skills this AI tool gets"
            @click="mode = { kind: 'changing-choice' }"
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
