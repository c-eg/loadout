<script setup lang="ts">
import { computed, useTemplateRef, watch } from "vue";
import type { Target } from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import { handOffRowFocus } from "../../focus-handoff";
import TargetIcon from "../../icons/TargetIcon.vue";
import { focusScreenHeading } from "../../screen-heading";
import JumpSelect from "../JumpSelect.vue";
import { useLibrary } from "../library-store";
import type { InstallJob, PendingSkill } from "../skill-installs";
import { countOn, describeFolderSharing } from "../skill-places";
import { useBulkSwitch } from "./bulk-switch";
import NoMatches from "./NoMatches.vue";
import OwnVersions from "./OwnVersions.vue";
import PendingSkillRow from "./PendingSkillRow.vue";
import { useResultCount } from "./result-count";
import { useShelfSections } from "./shelf-sections";
import { useShelfSkills } from "./shelf-skills";
import { skillOf } from "./skill-sections";
import SkillBand from "./SkillBand.vue";
import SkillFilter from "./SkillFilter.vue";
import SkillLink from "./SkillLink.vue";
import SkillQuestion from "./SkillQuestion.vue";
import SkillRow from "./SkillRow.vue";
import SkillSearch from "./SkillSearch.vue";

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
const { skills, enabledTargets, installs, busy } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const jump = useTemplateRef("jump");
const search = useTemplateRef("search");

const shelf = useShelfSkills(() => target);
const { query, filter, filters, narrowed, shownSkills } = shelf;
const { listed, incoming, outside } = shelf;
const bulk = useBulkSwitch(() => target, shelf);
const { everything } = bulk;
const { sections, isExpanded, toggleSection } = useShelfSections(
  () => target,
  shelf,
  bulk
);
useResultCount(() => visible, shelf);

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

// An install that fails says so once, in the first of its rows.
const firstIncoming = computed(() => {
  const first = new Map<InstallJob, PendingSkill>();
  for (const row of incoming.value)
    if (!first.has(row.job)) first.set(row.job, row);
  return first;
});

const sharing = computed(() =>
  target
    ? describeFolderSharing(target, enabledTargets.value, library.targets.value)
    : ""
);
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

const hidingFilter = computed(() =>
  narrowed.value
    ? filters.value.find(({ value }) => value === filter.value)!.label
    : undefined
);
// The search box goes away with the last Skill, but what was typed in it stays.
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
      <SkillSearch
        v-if="!asking && skills.length"
        ref="search"
        v-model="query"
      />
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

      <SkillBand
        v-for="section in sections"
        :key="section.key"
        :label="section.label"
        :tally="section.tally"
        :action="section.action"
        :busy="busy"
        :expanded="isExpanded(section.key)"
        @toggle="toggleSection(section.key)"
        @act="section.act"
      >
        <template v-for="row in section.skills" :key="skillOf(row).name">
          <PendingSkillRow
            v-if="'job' in row"
            :row="row"
            :first="firstIncoming.get(row.job) === row"
            :busy="busy"
            @review="emit('review', $event)"
            @dismiss="installs.remove"
          />
          <SkillRow
            v-else
            :skill="row"
            :target="target"
            @open="emit('open', { kind: 'skill', name: row.name })"
          />
        </template>
      </SkillBand>

      <SkillBand
        v-if="outside.length"
        label="Added outside Loadout"
        :tally="countLabel(outside.length, 'Skill')"
        :expanded="isExpanded('unmanaged')"
        @toggle="toggleSection('unmanaged')"
      >
        <li
          v-for="{ name, description, places } in outside"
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
      </SkillBand>

      <NoMatches
        v-if="!sections.length && !outside.length && query.trim()"
        :query="query.trim()"
        :filter="hidingFilter"
        @clear="clearSearch"
        @search-all="searchEverySkill"
      />
      <div v-else-if="!skills.length && !incoming.length" class="nothing">
        <h2>Your Library is empty</h2>
        <button type="button" class="primary-button" @click="emit('add')">
          Add Skills
        </button>
      </div>
    </template>
  </div>
</template>
