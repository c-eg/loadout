<script setup lang="ts">
import { computed, ref, shallowRef, useId, useTemplateRef, watch } from "vue";
import type {
  LibrarySkill,
  SkillUpdateRequest,
  Target,
  TargetReference,
  UpdateSettings,
} from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import { handOffLostFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import KeepOrReplace, { type KeepOrReplaceAnswer } from "../KeepOrReplace.vue";
import JumpSelect from "../library/JumpSelect.vue";
import { useLibrary } from "../library/library-store";
import { namesOf, placesWith } from "../library/skill-places";
import { hasAvailableUpdate } from "../library/skill-status";
import { useLoadoutBridge } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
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

const newVersions = computed(() =>
  skills.value.filter(hasAvailableUpdate).map((skill) => ({
    skill,
    edited: placesWith(skill, enabledTargets.value, "modified"),
  }))
);
// What to do with each edited copy when its Skill updates to that version. A
// newer one asks again.
const answers = ref<Record<string, KeepOrReplaceAnswer | undefined>>({});
const answerKey = (skill: LibrarySkill, { id }: TargetReference) =>
  `${skill.name}/${id}/${hasAvailableUpdate(skill) ? skill.update.commitSha : ""}`;
// An answer lasts as long as its question.
watch(newVersions, (current) => {
  const open = new Set(
    current.flatMap(({ skill, edited }) =>
      edited.map((target) => answerKey(skill, target))
    )
  );
  answers.value = Object.fromEntries(
    Object.entries(answers.value).filter(([key]) => open.has(key))
  );
});
type NewVersion = (typeof newVersions.value)[number];
function isDecided({ skill, edited }: NewVersion) {
  return edited.every((target) => answers.value[answerKey(skill, target)]);
}
const ready = computed(() => newVersions.value.filter(isDecided));
const updateAllLabel = computed(() => {
  const { length } = newVersions.value;
  if (ready.value.length < length)
    return `Update ${ready.value.length} of ${length}`;
  return length > 1 ? `Update all ${length}` : "Update";
});
function requestFor({ skill, edited }: NewVersion): SkillUpdateRequest {
  return {
    skillName: skill.name,
    commitSha: skill.update.commitSha,
    ...(edited.length && {
      modifiedCopies: Object.fromEntries(
        edited.map((target) => [
          target.id,
          answers.value[answerKey(skill, target)] === "replace"
            ? "overwrite"
            : "skip",
        ])
      ),
    }),
  };
}
function update(some: NewVersion[]) {
  if (!busy.value && !checking.value)
    library.updateSkills(some.map(requestFor));
}
function editNote(skill: LibrarySkill, edited: Target[]) {
  if (edited.length > 1) {
    const open = edited.some(
      (target) => !answers.value[answerKey(skill, target)]
    );
    return `${edited.length} copies have edits.${open ? " Choose what happens to each one first." : ""}`;
  }
  const [target] = edited;
  if (!target) return "";
  const answer = answers.value[answerKey(skill, target)];
  return `${target.name}’s copy has edits. ${
    answer === "keep"
      ? "Updating leaves that copy alone."
      : answer === "replace"
        ? "Updating deletes them for good."
        : "Choose what happens to them first."
  }`;
}
function afterAnswer(answer?: KeepOrReplaceAnswer) {
  if (answer === "keep") return "stays as it is";
  return answer === "replace" ? "loses its edits for good" : "has edits";
}

// A Skill with a new version asks about its edited copies up there.
const changes = computed(() =>
  skills.value.flatMap((skill) => {
    const edited = hasAvailableUpdate(skill)
      ? []
      : placesWith(skill, enabledTargets.value, "modified");
    const missing = placesWith(skill, enabledTargets.value, "missing");
    return [
      ...(edited.length ? [describeChange(skill, edited, "edited")] : []),
      ...(missing.length ? [describeChange(skill, missing, "deleted")] : []),
    ];
  })
);
function describeChange(
  skill: LibrarySkill,
  places: Target[],
  kind: "edited" | "deleted"
) {
  const several = places.length > 1;
  const where = several ? `${places.length} AI tools` : namesOf(places);
  const edited = kind === "edited";
  return {
    key: `${skill.name}/${kind}`,
    skill,
    places,
    several,
    what: `${edited ? "was edited in" : "was deleted from"} ${where}`,
    help: edited
      ? "Keep the edits and Loadout stops updating that copy."
      : "It’s still in your Library.",
    leaveOne: edited ? "Keep edits" : "Leave off",
    fixOne: edited ? "Replace" : "Put back",
    leaveLabel: edited
      ? several
        ? "Keep all edits"
        : "Keep edits"
      : several
        ? `Leave all ${places.length} off`
        : "Leave it off",
    fixLabel: edited
      ? several
        ? "Replace all"
        : "Replace with Library version"
      : several
        ? `Put all ${places.length} back`
        : "Put it back",
    leave(some: Target[] = places) {
      if (busy.value) return;
      if (edited) library.keepEdits(skill, some);
      else library.leaveOff(skill, some);
    },
    fix(some: Target[] = places) {
      if (busy.value) return;
      if (edited) library.ask({ kind: "discard-edits", skill, targets: some });
      else library.restoreCopies(skill, some, false);
    },
  };
}

const unavailable = computed(() =>
  skills.value.flatMap((skill) =>
    skill.update?.kind === "unavailable"
      ? [{ skill, reason: skill.update.reason }]
      : []
  )
);
const allClear = computed(
  () =>
    !newVersions.value.length &&
    !changes.value.length &&
    !unavailable.value.length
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

// Settling a row removes it. Continue with the one that takes its place.
watch([newVersions, changes], () => {
  const row = document.activeElement?.closest(".update-row");
  const next = row?.nextElementSibling;
  void handOffLostFocus(root.value, () => {
    if (!visible) return;
    const control = next?.isConnected
      ? next.querySelector<HTMLElement>("button:not(:disabled), input")
      : undefined;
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
            v-if="ready.length"
            type="button"
            class="primary-button"
            :aria-disabled="busy || checking || undefined"
            @click="update(ready)"
          >
            {{ updateAllLabel }}
          </button>
        </div>
        <ul class="card">
          <li
            v-for="item in newVersions"
            :key="item.skill.name"
            class="update-row"
            :aria-label="item.skill.name"
          >
            <div class="update-line">
              <div class="update-what">
                <b>{{ item.skill.name }}</b>
                <p class="small muted">{{ item.skill.source.repository }}</p>
              </div>
              <a
                v-if="item.skill.update.compareUrl"
                class="small"
                :href="item.skill.update.compareUrl"
                @click.prevent="library.openChanges(item.skill)"
              >
                See what changed
                <span class="visually-hidden"
                  >in {{ item.skill.name }} (opens in browser)</span
                >
                <OutlineIcon name="external-link" />
              </a>
              <button
                type="button"
                class="secondary-button small-button"
                :aria-label="`Update ${item.skill.name}`"
                :disabled="!isDecided(item)"
                :aria-disabled="busy || checking || undefined"
                @click="update([item])"
              >
                Update
              </button>
            </div>
            <div v-if="item.edited.length" class="notice compact">
              <p>{{ editNote(item.skill, item.edited) }}</p>
              <KeepOrReplace
                v-if="item.edited.length === 1"
                v-model="answers[answerKey(item.skill, item.edited[0]!)]"
                :label="`Edits to ${item.skill.name} in ${item.edited[0]!.name}`"
                keep-label="Keep edits"
                replace-label="Replace"
              />
              <template v-else>
                <div
                  v-for="target in item.edited"
                  :key="target.id"
                  class="notice-row"
                >
                  <TargetIcon :id="target.id" />
                  <p>
                    <b>{{ target.name }}</b>
                    {{ afterAnswer(answers[answerKey(item.skill, target)]) }}
                  </p>
                  <KeepOrReplace
                    v-model="answers[answerKey(item.skill, target)]"
                    :label="`Edits to ${item.skill.name} in ${target.name}`"
                    keep-label="Keep edits"
                    replace-label="Replace"
                  />
                </div>
              </template>
            </div>
          </li>
        </ul>
      </section>

      <section v-if="changes.length" :aria-labelledby="`${idPrefix}-outside`">
        <h2 :id="`${idPrefix}-outside`">Changed outside Loadout</h2>
        <ul class="card">
          <li
            v-for="item in changes"
            :key="item.key"
            class="update-row"
            :aria-label="`${item.skill.name} ${item.what}`"
          >
            <div class="update-line">
              <div class="update-what">
                <p>
                  <b>{{ item.skill.name }}</b> {{ item.what }}
                </p>
                <p class="small muted">{{ item.help }}</p>
              </div>
              <div class="update-actions">
                <button
                  type="button"
                  class="secondary-button small-button"
                  :aria-label="`${item.leaveLabel}: ${item.skill.name}`"
                  :aria-disabled="busy || undefined"
                  @click="item.leave()"
                >
                  {{ item.leaveLabel }}
                </button>
                <button
                  type="button"
                  class="secondary-button small-button"
                  :aria-label="`${item.fixLabel}: ${item.skill.name}`"
                  :aria-disabled="busy || undefined"
                  @click="item.fix()"
                >
                  {{ item.fixLabel }}
                </button>
              </div>
            </div>
            <ul v-if="item.several" class="change-places">
              <li v-for="target in item.places" :key="target.id">
                <TargetIcon :id="target.id" />
                <span>{{ target.name }}</span>
                <button
                  type="button"
                  class="secondary-button small-button"
                  :aria-label="`${item.leaveOne}: ${item.skill.name} in ${target.name}`"
                  :aria-disabled="busy || undefined"
                  @click="item.leave([target])"
                >
                  {{ item.leaveOne }}
                </button>
                <button
                  type="button"
                  class="secondary-button small-button"
                  :aria-label="`${item.fixOne}: ${item.skill.name} in ${target.name}`"
                  :aria-disabled="busy || undefined"
                  @click="item.fix([target])"
                >
                  {{ item.fixOne }}
                </button>
              </li>
            </ul>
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
