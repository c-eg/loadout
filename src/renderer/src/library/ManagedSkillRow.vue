<script setup lang="ts">
import { computed, ref } from "vue";
import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { gitHubSourceUrl } from "../../../shared/source-location";
import OutlineIcon from "../icons/OutlineIcon.vue";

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
const expanded = ref(false);
const driftLabels = { modified: "Modified", missing: "Missing" } as const;
const targetCopies = computed(() =>
  props.enabledTargets.map((target) => {
    const copy = props.skill.activeTargets.find(
      (active) => active.id === target.id
    )?.copy;
    const drift = copy === "modified" || copy === "missing" ? copy : undefined;
    return { target, active: !!copy, drift };
  })
);
const activeCount = computed(
  () => targetCopies.value.filter(({ active }) => active).length
);
const driftedCopies = computed(() =>
  targetCopies.value.filter(({ drift }) => drift)
);
const statuses = computed(() =>
  (["modified", "missing"] as const).filter((status) =>
    driftedCopies.value.some(({ drift }) => drift === status)
  )
);

function onSwitchChange(target: Target, event: Event) {
  const targetSwitch = event.target as HTMLInputElement;
  const requestedActive = targetSwitch.checked;
  targetSwitch.checked = !requestedActive;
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
        :aria-label="`${expanded ? 'Collapse' : 'Expand'} ${skill.name}`"
      >
        <OutlineIcon name="chevron-right" />
      </button>
      <a
        v-if="sourceUrl"
        class="skill-name"
        :href="sourceUrl"
        @click.prevent.stop="emit('viewSource')"
      >
        <span>{{ skill.name }}</span>
        <OutlineIcon name="external-link" />
      </a>
      <span v-else class="skill-name">{{ skill.name }}</span>
      <span v-if="skill.update?.kind === 'available'" class="update-badge">
        <OutlineIcon name="update" />
        Update available
      </span>
      <span
        v-for="status in statuses"
        :key="status"
        class="copy-badge"
        :data-copy="status"
      >
        <OutlineIcon :name="status" />
        {{ driftLabels[status] }}
      </span>
      <span class="skill-coverage">
        {{
          activeCount
            ? `${activeCount}/${enabledTargets.length} Targets`
            : "Not active in any Target"
        }}
      </span>
      <button
        v-if="skill.update?.kind === 'available'"
        type="button"
        class="secondary-button"
        :disabled="busy || checking"
        @click.stop="emit('update')"
      >
        <OutlineIcon name="update" /> Update
      </button>
    </div>
    <template v-if="expanded">
      <div v-if="driftedCopies.length" class="attention-strip">
        <p v-if="driftedCopies.length > 1" class="attention-heading">
          {{ driftedCopies.length }} Targets need attention
        </p>
        <div
          v-for="{ target, drift: copy } in driftedCopies"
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
                :disabled="busy"
                @click="emit('discardChanges', target)"
              >
                Discard changes
              </button>
              <button
                type="button"
                class="secondary-button"
                :disabled="busy"
                @click="emit('keepLocalCopy', target)"
              >
                Keep local copy
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                class="secondary-button"
                :disabled="busy"
                @click="emit('restore', target)"
              >
                Restore
              </button>
              <button
                type="button"
                class="secondary-button"
                :disabled="busy"
                @click="emit('toggle', target, false)"
              >
                Turn off
              </button>
            </template>
          </div>
        </div>
      </div>
      <div class="skill-summary">
        <div class="skill-details">
          <p class="skill-description">{{ skill.description }}</p>
          <span class="skill-source">
            From <span>{{ skill.source.repository }}</span>
          </span>
          <code v-if="skill.source.path !== ''" class="skill-folder">
            {{ skill.source.path }}
          </code>
          <div v-if="skill.update?.kind === 'available'" class="update-actions">
            <a
              v-if="skill.update.compareUrl"
              :href="skill.update.compareUrl"
              @click.prevent="emit('viewChanges')"
            >
              View changes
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
            :disabled="busy"
          >
            <legend class="skill-targets-legend">Active in</legend>
            <label
              v-for="{ target, active, drift } in targetCopies"
              :key="target.id"
              class="skill-target-option"
            >
              {{ target.name }}
              <span v-if="drift" class="copy-badge" :data-copy="drift">
                <OutlineIcon :name="drift" />
                {{ driftLabels[drift] }}
              </span>
              <input
                class="target-switch"
                type="checkbox"
                role="switch"
                :aria-label="target.name"
                :aria-description="drift && driftLabels[drift]"
                :checked="active"
                @change="onSwitchChange(target, $event)"
              />
            </label>
          </fieldset>
          <div class="skill-removal">
            <button
              type="button"
              class="remove-skill"
              :disabled="busy"
              @click="emit('remove')"
            >
              <OutlineIcon name="trash" />
              Remove from Library
            </button>
          </div>
        </div>
      </div>
    </template>
  </li>
</template>
