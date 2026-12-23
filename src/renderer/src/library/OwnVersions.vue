<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import KeepOrReplace from "../KeepOrReplace.vue";

const { target, skillNames, busy } = defineProps<{
  target: Target;
  skillNames: string[];
  busy: boolean;
}>();
const emit = defineEmits<{ replace: [skillNames: string[]]; done: [] }>();

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });
const answers = ref<Record<string, "keep" | "replace">>({});
const introId = useId();
const replacing = computed(() =>
  skillNames.filter((name) => answers.value[name] === "replace")
);
const decided = computed(() => skillNames.every((name) => answers.value[name]));

function answerAll(answer: "keep" | "replace") {
  answers.value = Object.fromEntries(skillNames.map((name) => [name, answer]));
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
      {{ countLabel(skillNames.length, "Skill") }}, so Loadout left
      {{ skillNames.length === 1 ? "it" : "them" }} alone.
    </p>
    <div v-if="skillNames.length > 2" class="notice-row">
      <b>All {{ skillNames.length }}</b>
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
    <div v-for="name in skillNames" :key="name" class="notice-row">
      <b>{{ name }}</b>
      <KeepOrReplace
        v-model="answers[name]"
        :label="`${target.name}’s own ${name}`"
      />
    </div>
    <div v-if="decided" class="notice-row">
      <p>
        {{
          replacing.length
            ? `${target.name}’s own ${conjunction.format(replacing)} will be deleted for good.`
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
