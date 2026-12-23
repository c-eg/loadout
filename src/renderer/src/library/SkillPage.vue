<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { gitHubSourceUrl } from "../../../shared/source-location";
import { handOffLostFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { requestedState } from "../requested-state";
import { focusScreenHeading } from "../screen-heading";
import ChangesLink from "../updates/ChangesLink.vue";
import { useLibrary } from "./library-store";
import {
  copyIn,
  describeSharing,
  isOn,
  namesOf,
  placesWith,
} from "./skill-places";
import { hasAvailableUpdate } from "./skill-status";

const { skill, from } = defineProps<{
  skill: LibrarySkill;
  // Where Back leads.
  from: string;
}>();
const emit = defineEmits<{ back: []; decide: [] }>();

const library = useLibrary();
const { targets, enabledTargets, busy, checks } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const headingId = useId();
function focusHeading() {
  focusScreenHeading(heading.value);
}
defineExpose({ focusHeading });
// Updating removes its button.
watch(
  () => skill,
  () => handOffLostFocus(root.value, focusHeading)
);

const sourceUrl = computed(() => gitHubSourceUrl(skill.source));
const edited = computed(() =>
  placesWith(skill, enabledTargets.value, "modified")
);
const missing = computed(() =>
  placesWith(skill, enabledTargets.value, "missing")
);
// Updates is the one place to decide about these, so this only says what
// happened and leads there.
function describeOutside(places: Target[], what: "edited" | "deleted") {
  if (!places.length) return [];
  return places.length > 1
    ? [`${places.length} copies were ${what} outside Loadout.`]
    : [`${namesOf(places)}’s copy was ${what} outside Loadout.`];
}
const outside = computed(() =>
  [
    ...describeOutside(edited.value, "edited"),
    ...describeOutside(missing.value, "deleted"),
  ].join(" ")
);
// A new version waits for the edits to be settled.
const canUpdate = computed(
  () => hasAvailableUpdate(skill) && !edited.value.length
);

const places = computed(() =>
  enabledTargets.value.map((target) => {
    const copy = copyIn(skill, target);
    const own = !copy && library.hasOwnVersion(skill.name, target);
    return {
      target,
      on: isOn(skill, target),
      mark:
        copy === "modified"
          ? "Edited"
          : copy === "missing"
            ? "Deleted"
            : own
              ? "Has its own"
              : "",
      tone:
        copy === "modified"
          ? "edited"
          : copy === "missing"
            ? "missing"
            : undefined,
    };
  })
);
const offTargets = computed(() =>
  enabledTargets.value.filter((target) => !isOn(skill, target))
);
const syncedTargets = computed(() =>
  placesWith(skill, enabledTargets.value, "synced")
);
// Paused, undetected and disabled AI tools can all keep their copies.
const unchecked = computed(() =>
  skill.activeTargets.filter(({ copy }) => copy === "not-checked")
);
const sharing = computed(() =>
  describeSharing(
    enabledTargets.value.filter((target) => isOn(skill, target)),
    targets.value
  )
);

function toggle(target: Target, event: Event) {
  const active = requestedState(event, isOn(skill, target));
  if (!busy.value) library.setSkillActive(skill, target, { active });
}

function update() {
  if (busy.value || checks.checking.value || !hasAvailableUpdate(skill)) return;
  library.updateSkills([
    { skillName: skill.name, commitSha: skill.update.commitSha },
  ]);
}
</script>

<template>
  <article ref="root" class="detail" :aria-labelledby="headingId">
    <button
      type="button"
      class="secondary-button small-button back"
      @click="emit('back')"
    >
      <OutlineIcon name="chevron-right" />{{ from }}
    </button>
    <header>
      <h1 :id="headingId" ref="heading">{{ skill.name }}</h1>
      <p>{{ skill.description }}</p>
      <p class="small">
        <a
          v-if="sourceUrl"
          :href="sourceUrl"
          @click.prevent="library.openSource(skill)"
        >
          {{ skill.source.repository }} on GitHub
          <span class="visually-hidden">(opens in browser)</span>
          <OutlineIcon name="external-link" />
        </a>
        <template v-else>{{ skill.source.repository }}</template>
      </p>
    </header>

    <div v-if="outside" class="notice compact">
      <p>{{ outside }}</p>
      <button
        type="button"
        class="small-button"
        :class="canUpdate ? 'secondary-button' : 'primary-button'"
        @click="emit('decide')"
      >
        Decide in Updates
      </button>
    </div>

    <div v-if="hasAvailableUpdate(skill)" class="new-version">
      <p>
        {{
          canUpdate
            ? "There’s a new version."
            : "A new version is waiting for your decision."
        }}
        <ChangesLink :skill="skill" />
      </p>
      <button
        v-if="canUpdate"
        type="button"
        class="primary-button small-button"
        :aria-disabled="busy || checks.checking.value || undefined"
        @click="update"
      >
        Update
      </button>
    </div>
    <p v-else-if="skill.update?.kind === 'unavailable'" class="muted">
      Loadout couldn’t check this Skill for updates. {{ skill.update.reason }}
    </p>

    <section v-if="enabledTargets.length" :aria-labelledby="`${headingId}-use`">
      <div class="use-head">
        <h2 :id="`${headingId}-use`">Use it in</h2>
        <template v-if="enabledTargets.length > 1">
          <button
            type="button"
            class="secondary-button small-button"
            :aria-disabled="busy || !offTargets.length || undefined"
            @click="
              !busy &&
              offTargets.length &&
              library.setSkillActiveEverywhere(skill, offTargets, true)
            "
          >
            All on
          </button>
          <button
            type="button"
            class="secondary-button small-button"
            :aria-disabled="busy || !syncedTargets.length || undefined"
            @click="
              !busy &&
              syncedTargets.length &&
              library.setSkillActiveEverywhere(skill, syncedTargets, false)
            "
          >
            All off
          </button>
        </template>
      </div>
      <ul class="places">
        <li v-for="{ target, on, mark, tone } in places" :key="target.id">
          <label class="place">
            <TargetIcon :id="target.id" />
            {{ target.name }}
            <span
              v-if="mark"
              :id="`${headingId}-${target.id}`"
              class="skill-status"
              :data-tone="tone"
              >{{ mark }}</span
            >
            <input
              type="checkbox"
              role="switch"
              class="switch"
              :aria-label="target.name"
              :aria-describedby="mark ? `${headingId}-${target.id}` : undefined"
              :checked="on"
              :aria-disabled="busy || undefined"
              @change="toggle(target, $event)"
            />
          </label>
        </li>
      </ul>
      <p
        v-for="{ lender, text } in sharing"
        :key="lender.id"
        class="small muted"
      >
        {{ text }}
      </p>
    </section>
    <p v-if="unchecked.length" class="small muted">
      Loadout isn’t checking the
      {{ unchecked.length === 1 ? "copy" : "copies" }} in
      {{ namesOf(unchecked) }}.
    </p>

    <button
      type="button"
      class="secondary-button small-button destructive"
      :aria-disabled="busy || undefined"
      @click="!busy && library.ask({ kind: 'remove-from-library', skill })"
    >
      Remove from Library…
    </button>
  </article>
</template>
