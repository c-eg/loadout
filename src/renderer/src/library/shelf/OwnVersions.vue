<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type { Target } from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import { joinNames } from "../../join-names";
import KeepOrReplace, {
  type KeepOrReplaceAnswer,
} from "../../KeepOrReplace.vue";
import type { OwnVersion } from "../store/own-versions";

const { target, versions, busy } = defineProps<{
  target: Target;
  versions: OwnVersion[];
  busy: boolean;
}>();
const emit = defineEmits<{ replace: [versions: OwnVersion[]]; done: [] }>();

const answers = ref(new Map<string, KeepOrReplaceAnswer | undefined>());
const introId = useId();
const replacing = computed(() =>
  versions.filter(({ skillName }) => answers.value.get(skillName) === "replace")
);
const decided = computed(() =>
  versions.every(({ skillName }) => answers.value.get(skillName))
);

function answerAll(answer: KeepOrReplaceAnswer) {
  for (const { skillName } of versions) answers.value.set(skillName, answer);
}

function finish() {
  if (busy) return;
  if (replacing.value.length) emit("replace", replacing.value);
  else emit("done");
}
</script>

<template>
  <section class="notice" :aria-labelledby="introId">
    <p :id="introId">
      {{ target.name }} already had its own version of
      {{ countLabel(versions.length, "Skill") }}, so Loadout left
      {{ versions.length === 1 ? "it" : "them" }} alone.
    </p>
    <div v-if="versions.length > 2" class="notice-row">
      <b>All {{ versions.length }}</b>
      <div class="notice-actions">
        <button
          type="button"
          class="secondary-button small-button"
          @click="answerAll('keep')"
        >
          Keep all
        </button>
        <button
          type="button"
          class="secondary-button small-button"
          @click="answerAll('replace')"
        >
          Replace all
        </button>
      </div>
    </div>
    <div v-for="{ skillName } in versions" :key="skillName" class="notice-row">
      <b>{{ skillName }}</b>
      <KeepOrReplace
        :model-value="answers.get(skillName)"
        :label="`${target.name}’s own ${skillName}`"
        @update:model-value="answers.set(skillName, $event)"
      />
    </div>
    <div v-if="decided" class="notice-row">
      <p>
        {{
          replacing.length
            ? `${target.name}’s own ${joinNames(replacing.map(({ skillName }) => skillName))} will be deleted for good.`
            : "Nothing will change."
        }}
      </p>
      <button
        type="button"
        class="small-button"
        :class="replacing.length ? 'danger-button' : 'secondary-button'"
        :aria-disabled="busy || undefined"
        @click="finish"
      >
        {{
          replacing.length
            ? `Replace ${countLabel(replacing.length, "folder")}`
            : "Done"
        }}
      </button>
    </div>
  </section>
</template>
