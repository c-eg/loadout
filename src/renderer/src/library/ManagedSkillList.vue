<script setup lang="ts">
import {
  computed,
  onDeactivated,
  reactive,
  ref,
  useTemplateRef,
  watch,
} from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { hasAvailableUpdate, hasDrift } from "./skill-status";
import { repositorySections } from "./skill-sections";

const props = defineProps<{
  skills: LibrarySkill[];
  affectedSkills?: LibrarySkill[];
  enabledTargets: Target[];
  visible: boolean;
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
const filteredSkills = computed(() => groups.value[status.value]);
const announceResults = useAnnouncement();
// A confirmation can delay speech beyond the timer. Read the latest count
// on delivery without announcing background Library refreshes on their own.
function resultCount() {
  const count = filteredSkills.value.length;
  return count
    ? `${count} managed ${count === 1 ? "Skill" : "Skills"} shown.`
    : "No matching managed Skills.";
}

const filtersVisible = computed(() => props.visible && !props.affectedSkills);
let searchTimer: number | undefined;
function cancelResults() {
  window.clearTimeout(searchTimer);
  announceResults();
}
onDeactivated(cancelResults);
watch(filtersVisible, cancelResults);
watch([query, targetId, status], ([text], [previous], onCleanup) => {
  if (!filtersVisible.value) return;
  onCleanup(cancelResults);
  if (text && text !== previous)
    searchTimer = window.setTimeout(() => announceResults(resultCount), 300);
  else announceResults(resultCount);
});
const sections = computed(() =>
  repositorySections(filteredSkills.value, targetId.value)
);
const closed = reactive(new Set<string>());
// A newly discovered Skill can reveal its repository unless the user
// closed it after the refresh started.
const closedDuringRefresh = new Set<string>();
function beginRefresh() {
  closedDuringRefresh.clear();
}
// A retry after a failed load starts while this list is deactivated.
onDeactivated(() => closedDuringRefresh.clear());
function closeGroup(key: string) {
  closed.add(key);
  closedDuringRefresh.add(key);
}
watch([query, targetId, status], () => closed.clear());
watch(sections, (current) => {
  const keys = new Set(current.map((section) => section.key));
  for (const key of closed) if (!keys.has(key)) closed.delete(key);
});
function toggleGroup(key: string) {
  if (!closed.delete(key)) closeGroup(key);
}
function toggleGroups() {
  if (closed.size) closed.clear();
  else for (const section of sections.value) closeGroup(section.key);
}
const expandedDuringInspection = reactive(new Set<string>());
function expandAffected(skills: LibrarySkill[]) {
  expandedDuringInspection.clear();
  for (const skill of skills) expandedDuringInspection.add(skill.name);
}
const clearButton = useTemplateRef("clearButton");
function focusClearFilters() {
  if (!filtersVisible.value) return false;
  clearButton.value?.focus();
  return !!clearButton.value;
}

const expanded = reactive(new Set<string>());
watch(
  () => props.skills,
  (skills, previous) => {
    const installed = new Set(skills.map((skill) => skill.name));
    for (const name of expanded) {
      if (!installed.has(name)) expanded.delete(name);
    }
    const known = new Set(previous.map((skill) => skill.name));
    for (const section of sections.value) {
      if (closedDuringRefresh.has(section.key)) continue;
      if (section.skills.some((skill) => !known.has(skill.name)))
        closed.delete(section.key);
    }
  }
);

function rowProps(skill: LibrarySkill, expansion: Set<string>) {
  return {
    skill,
    enabledTargets: props.enabledTargets,
    expanded: expansion.has(skill.name),
    setExpanded(open: boolean) {
      if (open) expansion.add(skill.name);
      else expansion.delete(skill.name);
    },
  };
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
defineExpose({
  beginRefresh,
  resetFilters,
  focusSearch,
  focusClearFilters,
  expandAffected,
});
</script>

<template>
  <div class="managed-skill-list" role="group" aria-label="Managed Skills">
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
            aria-label="Search managed Skills"
            placeholder="Search managed Skills"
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
          v-if="filteredSkills.length"
          class="toggle-all"
          type="button"
          @click="toggleGroups"
        >
          {{ closed.size ? "Expand groups" : "Collapse groups" }}
        </button>
      </div>
    </div>
    <!-- Keep the original controls mounted for focus return after inspection. -->
    <div
      v-for="section in sections"
      :key="section.key"
      v-show="!affectedSkills"
      class="repository-group"
    >
      <h2>
        <button
          type="button"
          :aria-expanded="!closed.has(section.key)"
          @click="toggleGroup(section.key)"
        >
          <span class="skill-group-title">
            <OutlineIcon name="chevron-right" class="group-chevron" />
            <OutlineIcon name="branch" />
            <span>{{ section.label }}</span>{{ " " }}
            <span class="skill-group-count"
              >{{ section.skills.length }}
              <span class="visually-hidden">{{
                section.skills.length === 1 ? "Skill" : "Skills"
              }}</span>
            </span></span
          >{{ " " }}
          <span
            v-if="
              closed.has(section.key) && (section.updates || section.attention)
            "
            class="skill-group-notices"
          >
            <span v-if="section.updates"
              >{{ section.updates }}
              {{ section.updates === 1 ? "update" : "updates" }}</span
            >{{ " " }}
            <span v-if="section.attention"
              >{{ section.attention }}
              {{ section.attention === 1 ? "needs" : "need" }} attention</span
            >
          </span>
        </button>
      </h2>
      <ul
        v-if="!closed.has(section.key)"
        class="skill-list"
        :aria-label="section.label"
      >
        <slot
          v-for="skill in section.skills"
          :key="skill.name"
          v-bind="rowProps(skill, expanded)"
        />
      </ul>
    </div>
    <ul v-if="affectedSkills" class="skill-list" aria-label="Skills">
      <slot
        v-for="skill in affectedSkills"
        :key="skill.name"
        v-bind="rowProps(skill, expandedDuringInspection)"
      />
    </ul>
    <!-- Keep Clear filters mounted during inspection for the same focus return as a row. -->
    <div
      v-if="!filteredSkills.length"
      v-show="!affectedSkills"
      class="no-matches"
    >
      <template v-if="query.trim()">
        <h2>No managed Skills match “{{ query.trim() }}”</h2>
        <p>Search by name, description or GitHub repository.</p>
      </template>
      <h2 v-else>No managed Skills match your filters</h2>
      <button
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
