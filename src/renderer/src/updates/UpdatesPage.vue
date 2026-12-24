<script setup lang="ts">
import { computed, shallowRef, useId, useTemplateRef, watch } from "vue";
import type { Target, UpdateSettings } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import { handOffLostFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import JumpSelect from "../library/JumpSelect.vue";
import { useLibrary } from "../library/library-store";
import ResolveEdits from "../library/ResolveEdits.vue";
import { describeEditsStaying, editedIn } from "../library/skill-places";
import { hasAvailableUpdate } from "../library/skill-status";
import { useLoadoutBridge } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import ChangesLink from "./ChangesLink.vue";
import { timeAgo } from "./time-ago";
import { reserveMessage } from "./update-check-feedback";

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ show: [targetId: Target["id"] | undefined] }>();
const bridge = useLoadoutBridge();
const library = useLibrary();
const { state, skills, enabledTargets, busy, checks } = library;
const {
  wait,
  lastCheckedAt,
  upToDate,
  showProgress,
  checkUnavailable,
  checking,
} = checks;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const idPrefix = useId();
function focusHeading() {
  focusScreenHeading(heading.value);
}
defineExpose({ focusHeading });

const newVersions = computed(() => skills.value.filter(hasAvailableUpdate));
function update(some: typeof newVersions.value) {
  if (busy.value || checking.value) return;
  library.updateSkills(
    some.map(({ name, update: { commitSha } }) => ({
      skillName: name,
      commitSha,
    }))
  );
}

const unavailable = computed(() =>
  skills.value.flatMap((skill) =>
    skill.update?.kind === "unavailable"
      ? [{ skill, reason: skill.update.reason }]
      : []
  )
);
const allClear = computed(
  () => !newVersions.value.length && !unavailable.value.length
);

const allClearTitle = computed(() => {
  if (!skills.value.length) return "No Skills to check yet";
  // Only a check that covered every Skill can say there is nothing newer.
  return upToDate.value
    ? "Everything is up to date"
    : "Nothing needs a decision";
});

const now = shallowRef(Date.now());
const frequency = shallowRef<UpdateSettings["frequency"]>();
watch(
  () => [visible, lastCheckedAt.value, wait.value.kind],
  async () => {
    if (!visible) return;
    now.value = Date.now();
    // The wording only. A failed read isn't worth interrupting anyone for.
    frequency.value = await bridge
      .getUpdateSettings()
      .then((settings) => settings.frequency)
      .catch(() => undefined);
  },
  { immediate: true }
);
const schedule = computed(() => {
  if (!frequency.value) return "";
  if (frequency.value === "manual") return "Loadout only checks when you ask.";
  return `Loadout checks ${frequency.value === "6h" ? "every 6 hours" : "every day"} and lists anything new here.`;
});
const checkLine = computed(() => {
  if (wait.value.kind === "waiting") return wait.value.announcement;
  return lastCheckedAt.value === undefined
    ? "Not checked yet"
    : `Last checked ${timeAgo(lastCheckedAt.value, now.value)}`;
});
const waitReason = computed(() => {
  const github = wait.value.kind === "waiting" ? wait.value.github : undefined;
  if (!github) return "";
  return github.reason === "reserve"
    ? reserveMessage
    : "GitHub's rate limit is preventing more checks.";
});

// Updating a Skill removes its row. Continue with the one that takes its place.
watch(newVersions, () => {
  const row = document.activeElement?.closest(".update-row");
  const next = row?.nextElementSibling;
  void handOffLostFocus(root.value, () => {
    if (!visible) return;
    const stop = [row, next].find((item) => item?.isConnected);
    const control = stop?.querySelector<HTMLElement>("button");
    if (control) control.focus();
    else focusHeading();
  });
});
</script>

<template>
  <div ref="root" class="updates-page">
    <header class="view-head">
      <h1 ref="heading">Updates</h1>
      <JumpSelect current="updates" @show="(id) => emit('show', id)" />
      <template v-if="state.view === 'loaded'">
        <p v-if="skills.length" :id="`${idPrefix}-line`" class="small muted">
          {{ checkLine }}
        </p>
        <button
          type="button"
          :class="allClear ? 'primary-button' : 'secondary-button'"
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
        <span class="all-clear-icon">
          <OutlineIcon :name="skills.length ? 'check' : 'library'" />
        </span>
        <h2>{{ allClearTitle }}</h2>
        <p class="muted">{{ schedule }}</p>
      </div>

      <section v-if="newVersions.length" :aria-labelledby="`${idPrefix}-new`">
        <div class="section-head">
          <h2 :id="`${idPrefix}-new`">New versions</h2>
          <button
            v-if="newVersions.length > 1"
            type="button"
            class="primary-button"
            :aria-disabled="busy || checking || undefined"
            @click="update(newVersions)"
          >
            Update all {{ newVersions.length }}
          </button>
        </div>
        <ul class="card">
          <li
            v-for="skill in newVersions"
            :key="skill.name"
            class="update-row"
            :aria-label="skill.name"
          >
            <div class="update-line">
              <div class="update-what">
                <b>{{ skill.name }}</b>
                <p class="small muted">{{ skill.source.repository }}</p>
                <div
                  v-if="editedIn(skill, enabledTargets).length"
                  class="edits-note small"
                >
                  <p>
                    {{ describeEditsStaying(editedIn(skill, enabledTargets)) }}
                  </p>
                  <ResolveEdits
                    :skill="skill"
                    :places="editedIn(skill, enabledTargets)"
                  />
                </div>
              </div>
              <ChangesLink :skill="skill" class="small" />
              <button
                type="button"
                class="small-button"
                :class="
                  newVersions.length > 1 ? 'secondary-button' : 'primary-button'
                "
                :aria-label="`Update ${skill.name}`"
                :aria-disabled="busy || checking || undefined"
                @click="update([skill])"
              >
                Update
              </button>
            </div>
          </li>
        </ul>
      </section>

      <section
        v-if="unavailable.length"
        :aria-labelledby="`${idPrefix}-unavailable`"
      >
        <h2 :id="`${idPrefix}-unavailable`">Couldn’t check</h2>
        <ul class="card">
          <li
            v-for="{ skill, reason } in unavailable"
            :key="skill.name"
            class="update-row"
            :aria-label="skill.name"
          >
            <div class="update-line">
              <div class="update-what">
                <b>{{ skill.name }}</b>
                <p class="small muted">{{ skill.source.repository }}</p>
                <p class="small">{{ reason }}</p>
              </div>
            </div>
          </li>
        </ul>
      </section>
      <p v-if="!allClear" class="small muted">
        {{ countLabel(skills.length, "Skill") }} in your Library. {{ schedule }}
      </p>
    </template>
  </div>
</template>
