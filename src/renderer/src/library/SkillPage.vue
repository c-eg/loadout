<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { gitHubSourceUrl } from "../../../shared/source-location";
import { handOffLostFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { focusScreenHeading } from "../screen-heading";
import { useLibrary } from "./library-store";
import { copyIn, isOn, namesOf, placesWith } from "./skill-places";
import { hasAvailableUpdate } from "./skill-status";

const { skill, from } = defineProps<{
  skill: LibrarySkill;
  // Where Back leads.
  from: string;
}>();
const emit = defineEmits<{ back: []; showUpdates: [] }>();

const library = useLibrary();
const { enabledTargets, outsideSkills, busy, checks } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const headingId = useId();
function focusHeading() {
  focusScreenHeading(heading.value);
}
defineExpose({ focusHeading });
// Settling a notice removes its buttons.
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
// Edits come first. The missing copies get their turn once those are settled.
const notice = computed(() => {
  const places = edited.value.length ? edited.value : missing.value;
  if (!places.length) return undefined;
  const several = places.length > 1;
  const isEdited = edited.value.length > 0;
  const what = isEdited ? "edited" : "deleted";
  return {
    places,
    several,
    isEdited,
    title: several
      ? `${places.length} copies were ${what} outside Loadout.`
      : `${places[0]!.name}’s copy was ${what} outside Loadout.`,
    help: isEdited
      ? `If you keep the edits, Loadout stops updating ${several ? "those copies" : "that copy"}.`
      : "",
    leave: isEdited
      ? "Keep the edits"
      : several
        ? "Leave them off"
        : "Leave it off",
    fix: isEdited
      ? several
        ? "Replace them"
        : "Replace it"
      : several
        ? "Put them back"
        : "Put it back",
  };
});
function leave() {
  const current = notice.value;
  if (!current || busy.value) return;
  if (current.isEdited) library.keepEdits(skill, current.places);
  else library.leaveOff(skill, current.places);
}
function fix() {
  const current = notice.value;
  if (!current || busy.value) return;
  if (current.isEdited)
    library.ask({ kind: "discard-edits", skill, targets: current.places });
  else library.restoreCopies(skill, current.places, false);
}

const places = computed(() =>
  enabledTargets.value.map((target) => {
    const copy = copyIn(skill, target);
    const own =
      !copy &&
      outsideSkills.value.some(
        (other) => other.name === skill.name && other.target.id === target.id
      );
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
const borrowers = computed(() =>
  enabledTargets.value.flatMap((lender) => {
    if (!isOn(skill, lender)) return [];
    const readers = offTargets.value.filter((target) =>
      lender.alsoReadBy?.some(({ id }) => id === target.id)
    );
    return readers.length
      ? [`${namesOf(readers)} can already use ${lender.name}’s copy.`]
      : [];
  })
);

function toggle(target: Target, event: Event) {
  const control = event.target as HTMLInputElement;
  const active = control.checked;
  control.checked = isOn(skill, target);
  if (busy.value) return;
  if (active && copyIn(skill, target) === "missing")
    library.restoreCopies(skill, [target], false);
  else library.setSkillActive(skill, target, { active });
}

function update() {
  if (busy.value || checks.checking.value || !hasAvailableUpdate(skill)) return;
  // Every edited copy needs an answer, and Updates asks for them.
  if (edited.value.length) return emit("showUpdates");
  library.updateSkills([
    { skillName: skill.name, commitSha: skill.update.commitSha },
  ]);
}
</script>

<template>
  <article ref="root" class="detail" :aria-labelledby="headingId">
    <button type="button" class="quiet-button back" @click="emit('back')">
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
        </a>
        <template v-else>{{ skill.source.repository }}</template>
      </p>
    </header>

    <div v-if="notice" class="notice">
      <p>
        <strong>{{ notice.title }}</strong> {{ notice.help }}
      </p>
      <div class="notice-actions">
        <button
          type="button"
          class="secondary-button small-button"
          :aria-disabled="busy || undefined"
          @click="leave"
        >
          {{ notice.leave }}
        </button>
        <button
          type="button"
          class="secondary-button small-button"
          :aria-disabled="busy || undefined"
          @click="fix"
        >
          {{ notice.fix }}
        </button>
        <button
          v-if="notice.several"
          type="button"
          class="link-button"
          @click="emit('showUpdates')"
        >
          Decide one at a time
        </button>
      </div>
    </div>

    <div v-if="hasAvailableUpdate(skill)" class="new-version">
      <p>
        There’s a new version.
        <a
          v-if="skill.update.compareUrl"
          :href="skill.update.compareUrl"
          @click.prevent="library.openChanges(skill)"
        >
          See what changed
          <span class="visually-hidden">(opens in browser)</span>
        </a>
      </p>
      <button
        type="button"
        class="secondary-button small-button"
        :aria-disabled="busy || checks.checking.value || undefined"
        @click="update"
      >
        {{ edited.length ? "Update…" : "Update" }}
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
            class="quiet-button"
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
            class="quiet-button"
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
      <p v-for="line in borrowers" :key="line" class="small muted">
        {{ line }}
      </p>
    </section>
    <p v-if="unchecked.length" class="small muted">
      Loadout isn’t checking the
      {{ unchecked.length === 1 ? "copy" : "copies" }} in
      {{ namesOf(unchecked) }}.
    </p>

    <button
      type="button"
      class="quiet-button destructive"
      :aria-disabled="busy || undefined"
      @click="!busy && library.ask({ kind: 'remove-from-library', skill })"
    >
      Remove from Library…
    </button>
  </article>
</template>
