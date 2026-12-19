<script setup lang="ts">
import { computed, nextTick, reactive, ref, useTemplateRef, watch } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { hasAvailableUpdate, hasDrift } from "./skill-status";

const props = defineProps<{
  skills: LibrarySkill[];
  affectedSkills?: LibrarySkill[];
  enabledTargets: Target[];
  busy: boolean;
}>();
const search = useTemplateRef("search");
const query = ref("");
const targetId = ref<Target["id"] | "">("");
watch(
  () => props.enabledTargets,
  (targets) => {
    if (!targets.some((target) => target.id === targetId.value))
      targetId.value = "";
  }
);

const status = ref<keyof typeof groups.value>("All");
const groups = computed(() => {
  // Uppercasing treats both forms of Greek sigma alike, even mid-query.
  const text = query.value.trim().toUpperCase();
  const matches = props.skills.filter((skill) => {
    if (
      targetId.value &&
      !skill.activeTargets.some((target) => target.id === targetId.value)
    )
      return false;
    return (
      !text ||
      [skill.name, skill.description, skill.source.repository].some((field) =>
        field.toUpperCase().includes(text)
      )
    );
  });
  return {
    All: matches,
    "Updates available": matches.filter(hasAvailableUpdate),
    "Needs attention": matches.filter((skill) =>
      hasDrift(skill, targetId.value)
    ),
  };
});
const visibleSkills = computed(
  () => props.affectedSkills ?? groups.value[status.value]
);
// Keep original rows mounted so the control that led to the toast can
// receive focus again. Put hidden rows last to preserve the list dividers.
const affected = computed(() => new Set(props.affectedSkills));
const renderedSkills = computed(() => {
  const filtered = groups.value[status.value];
  if (!props.affectedSkills) return filtered;
  return [
    ...props.affectedSkills,
    ...filtered.filter((skill) => !affected.value.has(skill)),
  ];
});
const expandedDuringInspection = reactive(new Set<string>());
function expandAffected(skills: LibrarySkill[]) {
  expandedDuringInspection.clear();
  for (const skill of skills) expandedDuringInspection.add(skill.name);
}
const rows = useTemplateRef("rows");
const clearButton = useTemplateRef("clearButton");
// Disabling a row action while it runs can blur it before its row disappears.
let rowHadFocus = false;
watch(
  [() => props.busy, () => visibleSkills.value.length],
  async ([busy, count], [wasBusy, previousCount]) => {
    const inRow = rows.value?.contains(document.activeElement);
    if (!wasBusy && busy) rowHadFocus = !!inRow;
    if (previousCount && !count && (inRow || (wasBusy && rowHadFocus))) {
      await nextTick();
      if (document.activeElement === document.body) clearButton.value?.focus();
    }
  }
);

const expanded = reactive(new Set<string>());
const activeExpansion = computed(() =>
  props.affectedSkills ? expandedDuringInspection : expanded
);
watch(
  () => props.skills,
  (skills) => {
    const installed = new Set(skills.map((skill) => skill.name));
    for (const name of expanded) {
      if (!installed.has(name)) expanded.delete(name);
    }
  }
);
const allExpanded = computed(
  () =>
    visibleSkills.value.length > 0 &&
    visibleSkills.value.every((skill) => activeExpansion.value.has(skill.name))
);

function setExpanded(name: string, open: boolean) {
  if (open) activeExpansion.value.add(name);
  else activeExpansion.value.delete(name);
}

function toggleAll() {
  const open = !allExpanded.value;
  for (const skill of visibleSkills.value) setExpanded(skill.name, open);
}

function clearSearch() {
  query.value = "";
  search.value?.focus();
}

function resetFilters() {
  status.value = "All";
  targetId.value = "";
  query.value = "";
}

function clearFilters() {
  resetFilters();
  search.value?.focus();
}

function focusSearch() {
  search.value?.focus({ preventScroll: true });
}
defineExpose({ resetFilters, focusSearch, expandAffected });
</script>

<template>
  <div class="managed-skill-list">
    <div
      v-show="!affectedSkills"
      class="library-filters"
      role="group"
      aria-label="Library filters"
    >
      <div class="library-filter-row">
        <div class="library-search">
          <OutlineIcon name="search" />
          <input
            ref="search"
            v-model="query"
            type="search"
            aria-label="Search Skills"
            placeholder="Search Skills"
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
        <select v-model="targetId" aria-label="Filter by Target">
          <option value="">All Targets</option>
          <option
            v-for="target in enabledTargets"
            :key="target.id"
            :value="target.id"
          >
            {{ target.name }}
          </option>
        </select>
      </div>
      <div class="library-filter-row">
        <button
          v-for="(skills, label) in groups"
          :key="label"
          type="button"
          class="status-filter"
          :aria-pressed="status === label"
          @click="status = label"
        >
          {{ label }} <span>{{ skills.length }}</span>
        </button>
        <button
          class="toggle-all"
          type="button"
          :disabled="!visibleSkills.length"
          @click="toggleAll"
        >
          {{ allExpanded ? "Collapse all" : "Expand all" }}
        </button>
      </div>
    </div>
    <ul
      v-if="visibleSkills.length"
      ref="rows"
      class="skill-list"
      aria-label="Skills"
    >
      <template v-for="skill in renderedSkills" :key="skill.name">
        <slot
          :skill="skill"
          :shown="!affectedSkills || affected.has(skill)"
          :last="skill === visibleSkills.at(-1)"
          :enabled-targets="enabledTargets"
          :expanded="
            affected.has(skill)
              ? expandedDuringInspection.has(skill.name)
              : expanded.has(skill.name)
          "
          :set-expanded="setExpanded"
        />
      </template>
    </ul>
    <div class="no-matches">
      <span aria-live="polite">{{
        visibleSkills.length ? "" : "No Skills match your filters."
      }}</span>
      <button
        v-if="!visibleSkills.length"
        ref="clearButton"
        type="button"
        class="secondary-button"
        @click="clearFilters"
      >
        Clear filters
      </button>
    </div>
  </div>
</template>
