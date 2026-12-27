<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef, watch } from "vue";
import { useGitHubConnection } from "../github/github-connection";
import SsoLink from "../github/SsoLink.vue";
import type { SourceLookup } from "./source-lookup";

const { source, visible } = defineProps<{
  source: SourceLookup;
  visible: boolean;
  // Finding Skills is the page's main action until there are some to add.
  secondary: boolean;
}>();

const { input, lookup, find } = source;
const { needsAttention, openSettings } = useGitHubConnection();
const field = useTemplateRef("field");
const fieldId = useId();
const problemId = useId();
function focus() {
  field.value?.focus();
}
defineExpose({ focus });

const failed = computed(
  () =>
    lookup.value.kind === "failed" ||
    lookup.value.kind === "missing-public-repository" ||
    lookup.value.kind === "sso-required"
);

// Back to what the user has to correct.
watch(lookup, async () => {
  if (!failed.value) return;
  await nextTick();
  if (visible && document.activeElement?.closest(".repository-form")) focus();
});
</script>

<template>
  <form class="repository-form" @submit.prevent="find">
    <label :for="fieldId" class="small">GitHub repository</label>
    <div class="repository-field">
      <input
        :id="fieldId"
        ref="field"
        v-model="input"
        class="text-input"
        type="text"
        placeholder="owner/repo or a GitHub link"
        autocomplete="off"
        spellcheck="false"
        :aria-invalid="failed || undefined"
        :aria-describedby="failed ? problemId : undefined"
      />
      <button
        type="submit"
        :class="secondary ? 'secondary-button' : 'primary-button'"
        :disabled="!input.trim()"
        :aria-disabled="lookup.kind === 'finding' || undefined"
      >
        {{ lookup.kind === "finding" ? "Finding…" : "Find Skills" }}
      </button>
    </div>
  </form>

  <div
    v-if="lookup.kind === 'failed'"
    :id="problemId"
    role="alert"
    class="error-message"
  >
    <p>{{ lookup.message }}</p>
    <div v-if="needsAttention" class="notice-actions">
      <button
        type="button"
        class="secondary-button small-button"
        @click="openSettings"
      >
        Set up in Settings
      </button>
    </div>
  </div>
  <div
    v-else-if="lookup.kind === 'missing-public-repository'"
    :id="problemId"
    role="alert"
    class="card lookup-problem"
  >
    <p>
      Loadout can’t see <b>{{ lookup.repository }}</b>.
      <template v-if="lookup.canConnect">
        If it’s private, connect GitHub CLI. If not, check the spelling.
      </template>
      <template v-else>Check the spelling.</template>
    </p>
    <button
      v-if="lookup.canConnect"
      type="button"
      class="secondary-button small-button"
      @click="openSettings"
    >
      Set up in Settings
    </button>
  </div>
  <div
    v-else-if="lookup.kind === 'sso-required'"
    :id="problemId"
    role="alert"
    class="card lookup-problem"
  >
    <p>{{ lookup.message }}</p>
    <SsoLink :url="lookup.ssoUrl" />
  </div>
  <p v-else-if="lookup.kind === 'finding'" class="muted">Looking for Skills…</p>
</template>
