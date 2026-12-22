<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import { useSharedFolderNoteId } from "./shared-folder-note";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { formatActiveSkillCount } from "./format-managed-skill-count";
import TargetActionsMenu from "./TargetActionsMenu.vue";
import TargetPath from "./TargetPath.vue";

const props = defineProps<{
  title: string;
  visible: boolean;
  targets: Target[];
  variant: "detected" | "undetected";
  expandByDefault?: boolean;
  emptyMessage?: string;
  busy?: boolean;
}>();

const emit = defineEmits<{
  openFolder: [target: Target];
  toggle: [target: Target, enabled: boolean];
  chooseSkills: [target: Target];
  removeManagedSkills: [target: Target];
}>();

function onSwitchChange(target: Target, event: Event) {
  const targetSwitch = event.target as HTMLInputElement;
  const requestedEnabled = targetSwitch.checked;
  targetSwitch.checked = target.enabled;
  if (props.busy) return;
  emit("toggle", target, requestedEnabled);
}

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

function describeSkillChoice({ skillChoice }: Target) {
  if (!skillChoice) return;
  if (skillChoice.kind === "picked")
    return "New Skills stay off until you turn them on.";
  if (skillChoice.kind === "every") return "New Skills turn on here too.";
  const { repositories } = skillChoice;
  const sources =
    repositories.length > 3
      ? `${repositories.length} repositories`
      : conjunction.format(repositories);
  return `New Skills from ${sources} turn on here too.`;
}

const headingId = useId();
const listId = useId();
const noteId = useSharedFolderNoteId();
const enabledCount = computed(
  () => props.targets.filter((target) => target.enabled).length
);
const pausedCount = computed(
  () => props.targets.filter((target) => target.pause).length
);
const expansionChoice = ref<boolean>();
const expanded = computed(
  () =>
    props.variant === "detected" ||
    (expansionChoice.value ?? !!props.expandByDefault)
);
</script>

<template>
  <section class="target-group" :aria-labelledby="headingId">
    <h2 v-if="variant === 'detected'">
      <span :id="headingId">{{ title }}</span>
      · Managing Skills for {{ enabledCount }} of
      {{ countLabel(targets.length, "AI tool") }}
    </h2>
    <h2 v-else>
      <button
        class="target-group-toggle"
        type="button"
        :aria-expanded="expanded"
        :aria-controls="listId"
        @click="expansionChoice = !expanded"
      >
        <span :id="headingId">{{ title }}</span>
        <span class="target-group-summary">
          {{ targets.length }} not detected
          <strong v-if="pausedCount"> · {{ pausedCount }} paused</strong>
        </span>
        <OutlineIcon name="chevron-right" class="disclosure-icon" />
      </button>
    </h2>
    <p v-if="targets.length === 0" class="target-group-empty">
      {{ emptyMessage }}
    </p>
    <ul v-else v-show="expanded" :id="listId" class="target-list">
      <li
        v-for="target in targets"
        :key="target.id"
        class="target-row"
        :aria-label="target.name"
      >
        <div class="target-details">
          <span class="target-name">
            <TargetIcon :id="target.id" />
            {{ target.name }}
          </span>
          <TargetPath
            :path="target.skillsFolder"
            :target-name="target.name"
            :can-open="target.detected"
            :visible="visible && expanded"
            @open="emit('openFolder', target)"
          />
          <p
            v-if="target.sharedSkillsNote"
            :id="noteId(target)"
            class="target-note"
          >
            <strong>Shared folder</strong>
            {{ target.sharedSkillsNote }}
          </p>
          <p v-if="target.enabled && target.skillChoice" class="target-note">
            {{ describeSkillChoice(target) }}
          </p>
          <p v-if="target.pause" class="target-pause-note">
            <template
              v-for="(part, index) in target.pause.explanationParts"
              :key="index"
            >
              <template v-if="typeof part === 'string'">{{ part }}</template>
              <code v-else>{{ part.path }}</code>
            </template>
          </p>
        </div>
        <span v-if="target.pause" class="target-paused">
          <OutlineIcon name="paused" />
          Paused
        </span>
        <span v-else-if="variant === 'undetected'" class="target-undetected">
          Not detected
        </span>
        <div v-else class="target-actions">
          <span class="target-skill-count">
            {{ formatActiveSkillCount(target) }}
          </span>
          <button
            v-if="
              target.enabled &&
              (target.managedSkillCount ||
                target.outstandingSkillCount ||
                target.skillChoice)
            "
            type="button"
            class="secondary-button"
            :aria-label="`Choose Skills for ${target.name}`"
            :aria-disabled="busy || undefined"
            @click="!busy && emit('chooseSkills', target)"
          >
            Choose Skills
          </button>
          <div class="target-controls">
            <input
              class="target-switch"
              type="checkbox"
              role="switch"
              :checked="target.enabled"
              :aria-disabled="busy || undefined"
              :aria-label="`Manage Skills for ${target.name}`"
              :aria-describedby="noteId(target)"
              @change="onSwitchChange(target, $event)"
            />
            <!-- Holds the ⋯ button's place so switches line up across rows. -->
            <div class="target-menu-slot">
              <TargetActionsMenu
                v-if="target.enabled && target.managedSkillCount > 0"
                :target-name="target.name"
                :disabled="busy"
                @remove-managed-skills="emit('removeManagedSkills', target)"
              />
            </div>
          </div>
        </div>
      </li>
    </ul>
  </section>
</template>
