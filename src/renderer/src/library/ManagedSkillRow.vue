<script setup lang="ts">
import { computed, useId } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { gitHubSourceUrl } from "../../../shared/source-location";
import SharedFolderNotes from "./SharedFolderNotes.vue";
import { countLabel } from "../count-label";
import { useSharedFolderNoteId } from "../targets/shared-folder-note";
import OutlineIcon from "../icons/OutlineIcon.vue";
import DriftBadge from "./DriftBadge.vue";
import { hasAvailableUpdate, isDrift } from "./skill-status";

const props = defineProps<{
  skill: LibrarySkill;
  enabledTargets: Target[];
  busy: boolean;
  checking: boolean;
}>();

const emit = defineEmits<{
  toggle: [target: Target, active: boolean];
  remove: [];
  update: [];
  viewSource: [];
  viewChanges: [];
  discardChanges: [target: Target];
  keepLocalCopy: [target: Target];
  restore: [target: Target];
}>();

const sourceUrl = computed(() => gitHubSourceUrl(props.skill.source));
const expanded = defineModel<boolean>("expanded", { required: true });
const detailsId = useId();
const badgePrefix = useId();
const noteId = useSharedFolderNoteId();

const targetCopies = computed(() =>
  props.enabledTargets.map((target) => {
    const copy = props.skill.activeTargets.find(
      (active) => active.id === target.id
    )?.copy;
    return { target, copy };
  })
);
// Paused, undetected and disabled Targets can all retain placements.
const retainedTargets = computed(() =>
  props.skill.activeTargets.filter((active) => active.copy === "not-checked")
);
const coverage = computed(() => {
  const active = props.skill.activeTargets.length;
  if (!active) return "Not active in any AI tool";
  const unchecked = retainedTargets.value.length;
  // An install can reach this row before the Library refreshes its enabled Targets.
  const total = new Set(
    [...props.enabledTargets, ...props.skill.activeTargets].map(({ id }) => id)
  ).size;
  const count = `${active}/${countLabel(total, "AI tool")}`;
  return unchecked ? `${count} (${unchecked} not checked)` : count;
});
const driftedCopies = computed(() =>
  targetCopies.value.filter(({ copy }) => isDrift(copy))
);
const statuses = computed(() =>
  (["modified", "missing"] as const).filter((status) =>
    driftedCopies.value.some(({ copy }) => copy === status)
  )
);

function onSwitchChange(target: Target, active: boolean, event: Event) {
  const targetSwitch = event.target as HTMLInputElement;
  const requestedActive = targetSwitch.checked;
  targetSwitch.checked = active;
  if (props.busy) return;
  emit("toggle", target, requestedActive);
}
</script>

<template>
  <li class="skill-row managed-skill-row" :aria-label="skill.name">
    <div class="skill-header" @click="expanded = !expanded">
      <button
        type="button"
        class="skill-disclosure"
        :aria-expanded="expanded"
        :aria-controls="detailsId"
        :aria-label="`${expanded ? 'Collapse' : 'Expand'} ${skill.name}`"
      >
        <OutlineIcon name="chevron-right" class="disclosure-icon" />
      </button>
      <a
        v-if="sourceUrl"
        class="skill-name"
        :href="sourceUrl"
        @click.prevent.stop="emit('viewSource')"
      >
        <span>{{ skill.name }}</span>{{ " " }}
        <span class="visually-hidden">(opens in browser)</span>
        <OutlineIcon name="external-link" />
      </a>
      <span v-else class="skill-name">{{ skill.name }}</span>
      <button
        v-if="hasAvailableUpdate(skill)"
        type="button"
        class="secondary-button skill-update"
        :aria-label="`Update ${skill.name}`"
        aria-description="Update available"
        :aria-disabled="busy || checking || undefined"
        @click.stop="!busy && !checking && emit('update')"
      >
        <OutlineIcon name="update" /> Update
      </button>
      <DriftBadge v-for="status in statuses" :key="status" :status="status" />
      <span class="skill-coverage">{{ coverage }}</span>
    </div>
    <div :id="detailsId" :hidden="!expanded">
      <div v-if="expanded && driftedCopies.length" class="attention-strip">
        <p v-if="driftedCopies.length > 1" class="attention-heading">
          {{ driftedCopies.length }} AI tools need attention
        </p>
        <div
          v-for="{ target, copy } in driftedCopies"
          :key="target.id"
          role="group"
          class="copy-notice"
          :data-copy="copy"
          :aria-label="`${skill.name} in ${target.name}`"
        >
          <p class="copy-notice-message">
            <strong>{{ target.name }}</strong>'s copy
            {{
              copy === "modified"
                ? "has changes made outside Loadout."
                : "was deleted outside Loadout."
            }}
          </p>
          <div class="copy-notice-actions">
            <template v-if="copy === 'modified'">
              <button
                type="button"
                class="secondary-button"
                :aria-label="`Discard changes to ${skill.name} in ${target.name}`"
                :aria-disabled="busy || undefined"
                @click="!busy && emit('discardChanges', target)"
              >
                Discard changes
              </button>
              <button
                type="button"
                class="secondary-button"
                :aria-label="`Keep local copy of ${skill.name} in ${target.name}`"
                :aria-disabled="busy || undefined"
                @click="!busy && emit('keepLocalCopy', target)"
              >
                Keep local copy
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                class="secondary-button"
                :aria-label="`Restore ${skill.name} in ${target.name}`"
                :aria-disabled="busy || undefined"
                @click="!busy && emit('restore', target)"
              >
                Restore
              </button>
              <button
                type="button"
                class="secondary-button"
                :aria-label="`Turn off ${skill.name} in ${target.name}`"
                :aria-disabled="busy || undefined"
                @click="!busy && emit('toggle', target, false)"
              >
                Turn off
              </button>
            </template>
          </div>
        </div>
      </div>
      <div v-if="expanded" class="skill-summary">
        <div class="skill-details">
          <p class="skill-description">{{ skill.description }}</p>
          <span class="skill-source">
            From <span>{{ skill.source.repository }}</span>
          </span>
          <code v-if="skill.source.path !== ''" class="skill-folder">
            {{ skill.source.path }}
          </code>
          <div v-if="hasAvailableUpdate(skill)" class="update-actions">
            <a
              v-if="skill.update.compareUrl"
              :href="skill.update.compareUrl"
              @click.prevent="emit('viewChanges')"
            >
              View changes
              <span class="visually-hidden"
                >for {{ skill.name }} (opens in browser)</span
              >
              <OutlineIcon name="external-link" />
            </a>
          </div>
          <p
            v-if="skill.update?.kind === 'unavailable'"
            class="source-unavailable"
          >
            <span class="copy-badge">
              <OutlineIcon name="warning" />
              Source unavailable
            </span>
            {{ skill.update.reason }}
          </p>
        </div>
        <div class="skill-controls">
          <fieldset
            v-if="enabledTargets.length > 0"
            class="skill-targets"
            :aria-disabled="busy || undefined"
          >
            <legend class="skill-targets-legend">Active in</legend>
            <label
              v-for="{ target, copy } in targetCopies"
              :key="target.id"
              class="skill-target-option"
            >
              {{ target.name }}
              <DriftBadge
                v-if="isDrift(copy)"
                :id="badgePrefix + target.id"
                :status="copy"
              />
              <input
                class="target-switch"
                type="checkbox"
                role="switch"
                :aria-label="`${target.name} — ${skill.name}`"
                :aria-describedby="
                  [isDrift(copy) && badgePrefix + target.id, noteId(target)]
                    .filter(Boolean)
                    .join(' ') || undefined
                "
                :checked="!!copy"
                :aria-disabled="busy || undefined"
                @change="onSwitchChange(target, !!copy, $event)"
              />
            </label>
            <SharedFolderNotes :targets="enabledTargets" :note-id="noteId" />
          </fieldset>
          <span
            v-for="target in retainedTargets"
            :key="target.id"
            class="skill-source"
          >
            Loadout isn't checking the copy in {{ target.name }}.
          </span>
          <div class="skill-removal">
            <button
              type="button"
              class="remove-skill"
              :aria-label="`Remove from Library — ${skill.name}`"
              :aria-disabled="busy || undefined"
              @click="!busy && emit('remove')"
            >
              <OutlineIcon name="trash" />
              Remove from Library
            </button>
          </div>
        </div>
      </div>
    </div>
  </li>
</template>
