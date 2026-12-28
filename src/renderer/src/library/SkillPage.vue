<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from "vue";
import type { LibrarySkill } from "../../../shared/loadout-bridge";
import { gitHubSourceUrl } from "../../../shared/source-location";
import { handOffLostFocus } from "../focus-handoff";
import SsoLink from "../github/SsoLink.vue";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { focusScreenHeading } from "../screen-heading";
import ChangesLink from "../updates/ChangesLink.vue";
import UpdateProgress from "../updates/UpdateProgress.vue";
import { useLibrary } from "./library-store";
import { isEdited, namesOf } from "./skill-places";
import { hasAvailableUpdate } from "./skill-status";
import SkillPlaces from "./SkillPlaces.vue";

const { skill, from } = defineProps<{
  skill: LibrarySkill;
  // Where Back leads.
  from: string;
}>();
const emit = defineEmits<{ back: [] }>();

const library = useLibrary();
const { enabledTargets, busy, checks } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const headingId = useId();
function focusHeading() {
  focusScreenHeading(heading.value);
}
defineExpose({ focusHeading });
// Updating, or resolving an edited copy, removes its button.
watch(
  () => skill,
  () => handOffLostFocus(root.value, focusHeading)
);

const sourceUrl = computed(() => gitHubSourceUrl(skill.source));

// Paused, undetected and disabled AI tools can all keep their copies.
const unchecked = computed(() =>
  skill.activeTargets.filter(({ copy }) => copy === "not-checked")
);

function update() {
  if (hasAvailableUpdate(skill)) library.updateSkills([skill]);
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

    <div v-if="hasAvailableUpdate(skill)" class="new-version">
      <p>
        There’s a new version.
        <UpdateProgress :skill="skill">
          <ChangesLink :skill="skill" />
        </UpdateProgress>
      </p>
      <button
        type="button"
        class="primary-button small-button"
        :aria-disabled="busy || checks.checking.value || undefined"
        @click="update"
      >
        {{ isEdited(skill) ? "Update…" : "Update" }}
      </button>
    </div>
    <p v-else-if="skill.update?.kind === 'unavailable'" class="muted">
      Loadout couldn’t check this Skill for updates. {{ skill.update.reason }}
      <SsoLink :url="skill.update.ssoUrl" />
    </p>

    <SkillPlaces v-if="enabledTargets.length" :skill="skill" />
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
