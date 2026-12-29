<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import type { Target } from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import { joinNames } from "../../join-names";
import KeepOrReplace, {
  type KeepOrReplaceAnswer,
} from "../../KeepOrReplace.vue";
import { describeLeftAlone } from "../store/change-messages";
import type { OwnVersion } from "../store/follow-ups";

// An answer is about its files and the Library version that replaces them.
type Asked = OwnVersion & { commitSha?: string };

const { target, versions, busy } = defineProps<{
  target: Target;
  versions: Asked[];
  busy: boolean;
}>();
const emit = defineEmits<{ replace: [versions: OwnVersion[]]; done: [] }>();

const answers = ref(new Map<string, KeepOrReplaceAnswer | undefined>());

function answerKey({ skillName, version, commitSha }: Asked) {
  return JSON.stringify([skillName, version, commitSha]);
}

function answerTo(asked: Asked) {
  return answers.value.get(answerKey(asked));
}

// A question that comes back later starts without an answer.
watch(
  () => versions.map(answerKey),
  (open) => {
    for (const key of answers.value.keys()) {
      if (!open.includes(key)) {
        answers.value.delete(key);
      }
    }
  }
);
const introId = useId();
const replacing = computed(() =>
  versions.filter((asked) => answerTo(asked) === "replace")
);
const decided = computed(() => versions.every(answerTo));

function answerAll(answer: KeepOrReplaceAnswer) {
  for (const asked of versions) {
    answers.value.set(answerKey(asked), answer);
  }
}

function finish() {
  if (busy) {
    return;
  }

  if (replacing.value.length) {
    emit("replace", replacing.value);
  } else {
    emit("done");
  }
}
</script>

<template>
  <section class="notice" :aria-labelledby="introId">
    <p :id="introId">
      {{ describeLeftAlone(target, versions.length) }}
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
    <div v-for="asked in versions" :key="asked.skillName" class="notice-row">
      <b>{{ asked.skillName }}</b>
      <KeepOrReplace
        :model-value="answerTo(asked)"
        :label="`${target.name}’s own ${asked.skillName}`"
        @update:model-value="answers.set(answerKey(asked), $event)"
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
