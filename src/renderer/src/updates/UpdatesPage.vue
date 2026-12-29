<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { handOffRowFocus } from "../focus-handoff";
import SsoLink from "../github/SsoLink.vue";
import OutlineIcon from "../icons/OutlineIcon.vue";
import JumpSelect from "../library/JumpSelect.vue";
import { useLibrary } from "../library/library-store";
import { isModified, statusEverywhere } from "../library/skill-targets";
import { hasAvailableUpdate } from "../library/skill-status";
import { focusScreenHeading } from "../screen-heading";
import ChangesLink from "./ChangesLink.vue";
import { useCheckLine } from "./check-line";
import UpdateProgress from "./UpdateProgress.vue";
import UpdateRow from "./UpdateRow.vue";

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ show: [targetId: Target["id"] | undefined] }>();
const library = useLibrary();
const { state, skills, upToDate, enabledTargets, busy, checks } = library;
const { showProgress, checkUnavailable, checking } = checks;
const { checkLine, waitReason } = useCheckLine(() => visible, checks);
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const jump = useTemplateRef("jump");
const idPrefix = useId();

function focusHeading() {
  focusScreenHeading(heading.value);
}

defineExpose({ focusHeading, focusJump: () => jump.value?.focus() });

const newVersions = computed(() => skills.value.filter(hasAvailableUpdate));

// The ellipsis signals that the user must review Modified copies first.
function updateLabel(skill: LibrarySkill) {
  return isModified(skill) ? "Update…" : "Update";
}

const unavailable = computed(() =>
  skills.value.flatMap((skill) =>
    skill.update?.kind === "unavailable" ? [{ skill, ...skill.update }] : []
  )
);
const allClear = computed(
  () => !newVersions.value.length && !unavailable.value.length
);

const allClearTitle = computed(() => {
  if (!skills.value.length) {
    return "No Skills to check yet";
  }

  // Only a check that covered every Skill can say there is nothing newer.
  return upToDate.value
    ? "Everything is up to date"
    : "No new versions found yet";
});
const allClearIcon = computed(() => {
  if (!skills.value.length) {
    return "library";
  }

  return upToDate.value ? "check" : undefined;
});

// Updating a Skill removes its row.
watch(newVersions, () =>
  handOffRowFocus(root.value, ".update-row", () => visible, focusHeading)
);
</script>

<template>
  <div ref="root" class="updates-page">
    <header class="view-head">
      <h1 ref="heading">Updates</h1>
      <JumpSelect
        ref="jump"
        current="updates"
        @show="(id) => emit('show', id)"
      />
      <template v-if="state.view === 'loaded'">
        <p v-if="skills.length" :id="`${idPrefix}-line`" class="small muted">
          {{ checkLine }}
        </p>
        <button
          type="button"
          :class="newVersions.length ? 'secondary-button' : 'primary-button'"
          :disabled="!skills.length"
          :aria-disabled="busy || checkUnavailable || undefined"
          :aria-describedby="`${idPrefix}-line`"
          @click="checks.checkForUpdates"
        >
          <OutlineIcon name="refresh" :class="{ spinning: showProgress }" />
          {{ showProgress ? "Checking…" : "Check now" }}
        </button>
      </template>
    </header>
    <p v-if="waitReason" class="small muted">{{ waitReason }}</p>
    <p v-if="library.problemOn('updates')" role="alert" class="error-message">
      {{ library.problemOn("updates") }}
    </p>
    <template v-if="state.view === 'loaded'">
      <div v-if="allClear" class="card all-clear">
        <span v-if="allClearIcon" class="all-clear-icon">
          <OutlineIcon :name="allClearIcon" />
        </span>
        <h2>{{ allClearTitle }}</h2>
      </div>

      <section v-if="newVersions.length" :aria-labelledby="`${idPrefix}-new`">
        <div class="section-head">
          <h2 :id="`${idPrefix}-new`">New versions</h2>
          <button
            v-if="newVersions.length > 1"
            type="button"
            class="primary-button"
            :aria-disabled="busy || checking || undefined"
            @click="library.updateSkills(newVersions)"
          >
            {{ newVersions.some(isModified) ? "Update all…" : "Update all" }}
          </button>
        </div>
        <ul class="card">
          <UpdateRow
            v-for="skill in newVersions"
            :key="skill.name"
            :skill="skill"
          >
            <p
              v-if="isModified(skill)"
              class="skill-status small"
              data-tone="modified"
            >
              {{ statusEverywhere(skill, enabledTargets).text }}
            </p>
            <template #actions>
              <UpdateProgress :skill="skill">
                <ChangesLink :skill="skill" class="small" />
              </UpdateProgress>
              <button
                type="button"
                class="small-button"
                :class="
                  newVersions.length > 1 ? 'secondary-button' : 'primary-button'
                "
                :aria-label="`${updateLabel(skill)} ${skill.name}`"
                :aria-disabled="busy || checking || undefined"
                @click="library.updateSkills([skill])"
              >
                {{ updateLabel(skill) }}
              </button>
            </template>
          </UpdateRow>
        </ul>
      </section>

      <section
        v-if="unavailable.length"
        :aria-labelledby="`${idPrefix}-unavailable`"
      >
        <h2 :id="`${idPrefix}-unavailable`">Couldn’t check</h2>
        <ul class="card">
          <UpdateRow
            v-for="{ skill, reason, ssoUrl } in unavailable"
            :key="skill.name"
            :skill="skill"
          >
            <p class="small">{{ reason }}</p>
            <template #actions>
              <SsoLink :url="ssoUrl" :skill-name="skill.name" class="small" />
            </template>
          </UpdateRow>
        </ul>
      </section>
    </template>
  </div>
</template>
