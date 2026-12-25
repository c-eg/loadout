<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef, watch } from "vue";
import { useGitHubAccount } from "../github/github-account";
import type { SourceLookup } from "./source-lookup";

const { source, visible } = defineProps<{
  source: SourceLookup;
  visible: boolean;
  // Finding Skills is the page's main action until there are some to add.
  secondary: boolean;
}>();

const { input, lookup, find } = source;
const account = useGitHubAccount();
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
    lookup.value.kind === "missing-public-repository"
);
const canSignIn = computed(
  () =>
    account.access.value !== "unavailable" &&
    lookup.value.kind === "missing-public-repository" &&
    lookup.value.signInAvailable
);

// Back to what the user has to correct.
watch(lookup, async () => {
  if (!failed.value) return;
  await nextTick();
  if (visible && document.activeElement?.closest(".repository-form")) focus();
});
// The dialog can't return focus to a button that went away meanwhile.
watch(account.signingIn, async (open) => {
  if (open) return;
  await nextTick();
  if (visible && document.activeElement === document.body) focus();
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

  <p
    v-if="lookup.kind === 'failed'"
    :id="problemId"
    role="alert"
    class="error-message"
  >
    {{ lookup.message }}
  </p>
  <div
    v-else-if="lookup.kind === 'missing-public-repository'"
    :id="problemId"
    role="alert"
    class="card lookup-problem"
  >
    <p>
      Loadout can’t see <b>{{ lookup.repository }}</b>.
      <template v-if="canSignIn">
        If it’s private, sign in to GitHub. If not, check the spelling.
      </template>
      <template v-else>
        Check the spelling. Signing in to GitHub isn’t available on this
        computer, so only public repositories work.
      </template>
    </p>
    <button
      v-if="canSignIn"
      type="button"
      class="secondary-button small-button"
      @click="account.signIn('Your search will run again by itself.')"
    >
      Sign in to GitHub
    </button>
  </div>
  <p v-else-if="lookup.kind === 'finding'" class="muted">Looking for Skills…</p>
</template>
