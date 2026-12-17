<script setup lang="ts">
import { computed, reactive, ref, useTemplateRef, watch } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { hasAvailableUpdate, hasDrift } from "./skill-status";

const props = defineProps<{
  skills: LibrarySkill[];
  enabledTargets: Target[];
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
    "Needs attention": matches.filter(hasDrift),
  };
});
const visibleSkills = computed(() => groups.value[status.value]);
const expanded = reactive(new Set<string>());
const allExpanded = computed(
  () =>
    visibleSkills.value.length > 0 &&
    visibleSkills.value.every((skill) => expanded.has(skill.name))
);

function setExpanded(name: string, open: boolean) {
  if (open) expanded.add(name);
  else expanded.delete(name);
}

function toggleAll() {
  const open = !allExpanded.value;
  for (const skill of visibleSkills.value) setExpanded(skill.name, open);
}

function clearSearch() {
  query.value = "";
  search.value?.focus();
}

function clearFilters() {
  status.value = "All";
  targetId.value = "";
  clearSearch();
}
</script>

<template>
  <div class="library-filters" role="group" aria-label="Library filters">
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
  <ul v-if="visibleSkills.length" class="skill-list" aria-label="Skills">
    <template v-for="skill in visibleSkills" :key="skill.name">
      <slot
        :skill="skill"
        :enabled-targets="enabledTargets"
        :expanded="expanded.has(skill.name)"
        :set-expanded="setExpanded"
      />
    </template>
  </ul>
  <div v-else class="no-matches">
    <span role="status">No Skills match your filters.</span>
    <button type="button" class="secondary-button" @click="clearFilters">
      Clear filters
    </button>
  </div>
</template>
