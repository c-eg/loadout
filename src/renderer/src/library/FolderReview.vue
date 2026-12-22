<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import type { BuiltInTargetId, Target } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import TargetIcon from "../icons/TargetIcon.vue";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { isReplaceable, type ExistingFolder } from "./install-plan";

const { targets, folders, disabled } = defineProps<{
  targets: Target[];
  folders: ExistingFolder[];
  disabled: boolean;
}>();
const approved = defineModel<Set<string>>({ required: true });
const groups = computed(() =>
  targets
    .map((target) => {
      const rows = folders.filter((folder) => folder.target.id === target.id);
      const skills = rows.filter(isReplaceable);
      const replaced = rows.filter((row) => approved.value.has(row.key)).length;
      return { target, rows, skills, replaced };
    })
    .filter((group) => group.rows.length)
);
// The page asks which Skills to replace, so start at a tool that has one.
const firstGroup = computed(
  () => groups.value.find((group) => group.skills.length) ?? groups.value[0]
);
const current = ref(firstGroup.value?.target.id);
const active = computed(
  () =>
    groups.value.find((group) => group.target.id === current.value) ??
    firstGroup.value
);
// Stay on the fallback tool even if a later refresh restores the old one.
watch(
  () => active.value?.target.id,
  (id) => {
    current.value = id;
  }
);
const review = useTemplateRef("review");
const tools = useTemplateRef("tools");
const bulk = useTemplateRef("bulk");

// Capture the old tool before Vue replaces its controls. Moving to another
// tool's bulk checkbox would give a repeated Space press a different meaning.
function captureFocusFallback() {
  const focused = document.activeElement;
  if (!review.value?.contains(focused)) return;
  const fromTool = tools.value?.contains(focused);
  const previous = active.value?.target.id;
  return () =>
    fromTool || previous !== active.value?.target.id
      ? tools.value?.querySelector<HTMLButtonElement>(
          'button[aria-pressed="true"]'
        )
      : bulk.value;
}
defineExpose({ captureFocusFallback });

function summary({ rows, skills, replaced }: (typeof groups.value)[number]) {
  const skipped = rows.length - skills.length;
  return [
    ...(skills.length
      ? [`${skills.length - replaced} kept`, `${replaced} replaced`]
      : []),
    ...(skipped ? [`${skipped} skipped`] : []),
  ].join(" · ");
}

function choose(id: BuiltInTargetId) {
  current.value = id;
  // The tool list can stay pinned while the user scrolls down a long list.
  const list = tools.value;
  if (!list || getComputedStyle(list).position !== "sticky") return;
  const container = review.value;
  const main = container?.closest("main");
  if (
    container &&
    main &&
    container.getBoundingClientRect().top < main.getBoundingClientRect().top
  )
    container.scrollIntoView({ block: "start" });
}

function toggle(rows: ExistingFolder[], clear: boolean) {
  if (disabled) return;
  const next = new Set(approved.value);
  for (const { key } of rows) {
    if (clear) next.delete(key);
    else next.add(key);
  }
  approved.value = next;
}
</script>

<template>
  <div v-if="active" ref="review" class="folder-review">
    <div
      ref="tools"
      class="review-tools"
      role="group"
      aria-label="AI tools with existing folders"
    >
      <button
        v-for="group in groups"
        :key="group.target.id"
        type="button"
        :aria-pressed="active.target.id === group.target.id"
        @click="choose(group.target.id)"
      >
        <TargetIcon :id="group.target.id" />
        <span>
          <strong>{{ group.target.name }}</strong>
          <small>{{ summary(group) }}</small>
        </span>
      </button>
    </div>
    <section :aria-label="active.target.name">
      <header>
        <strong
          >{{ countLabel(active.rows.length, "existing folder") }} in
          {{ active.target.name }}</strong
        >
        <code>{{ active.target.skillsFolder }}</code>
      </header>
      <!-- A press spanning a refresh must not approve a different set on release. -->
      <label
        v-if="active.skills.length"
        class="replace-all"
        :key="JSON.stringify(active.skills.map((row) => row.key))"
      >
        <input
          ref="bulk"
          type="checkbox"
          :checked="active.replaced > 0"
          :indeterminate="
            active.replaced > 0 && active.replaced < active.skills.length
          "
          :aria-disabled="disabled || undefined"
          @click="disabled && $event.preventDefault()"
          @change="toggle(active.skills, active.replaced > 0)"
        />
        Replace all in {{ active.target.name }}
      </label>
      <template v-for="row in active.rows" :key="row.key">
        <p v-if="row.kind === 'blocked'" class="blocked-folder">
          <OutlineIcon name="warning" />{{ row.explanation }}
        </p>
        <label v-else>
          <input
            type="checkbox"
            :aria-label="`${row.skillName}, replace in ${active.target.name}`"
            :checked="approved.has(row.key)"
            :aria-disabled="disabled || undefined"
            @click="disabled && $event.preventDefault()"
            @change="toggle([row], approved.has(row.key))"
          />
          {{ row.skillName }}
          <small>{{ approved.has(row.key) ? "Replace" : "Keep" }}</small>
        </label>
      </template>
    </section>
  </div>
</template>
