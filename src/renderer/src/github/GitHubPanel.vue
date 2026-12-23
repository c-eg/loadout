<script setup lang="ts">
import { computed, useTemplateRef, watch } from "vue";
import { handOffLostFocus } from "../focus-handoff";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useGitHubAccount } from "./github-account";

defineProps<{ visible: boolean }>();
const { state, signIn, signOut } = useGitHubAccount();
const panel = useTemplateRef("panel");
const action = useTemplateRef("action");

const problem = computed(() => {
  if (state.value.kind === "reauthorize")
    return "Your GitHub sign-in ended. Sign in again to use private repositories.";
  return state.value.kind === "unavailable" ||
    state.value.kind === "storage-error"
    ? state.value.message
    : "";
});
const canSignOut = computed(
  () => state.value.kind === "signed-in" || state.value.kind === "storage-error"
);
const working = computed(
  () =>
    state.value.kind === "loading" ||
    state.value.kind === "signing-out" ||
    state.value.kind === "cancelling"
);

watch(
  () => state.value.kind,
  () => handOffLostFocus(panel.value, () => action.value?.focus())
);
</script>

<template>
  <div ref="panel" class="card">
    <LoadingSkeleton
      v-if="state.kind === 'loading'"
      shape="github"
      :visible="visible"
    />
    <div v-else class="set-row">
      <div class="set-label">
        <template v-if="state.kind === 'signed-in'">
          <b>Signed in as @{{ state.login }}</b>
          <p class="small muted">
            Private repositories also need the Loadout GitHub App. Signing out
            keeps your Skills on this computer.
          </p>
        </template>
        <template v-else>
          <b>Not signed in</b>
          <p class="small muted">
            You only need this for private repositories, or if GitHub limits
            your requests. Signing in raises the limit from 60 to 5,000 an hour.
          </p>
        </template>
        <p v-if="problem" role="alert" class="error-message">{{ problem }}</p>
      </div>
      <button
        ref="action"
        type="button"
        class="secondary-button"
        :aria-disabled="working || undefined"
        @click="!working && (canSignOut ? signOut() : signIn())"
      >
        {{
          state.kind === "signing-out"
            ? "Signing out…"
            : canSignOut
              ? "Sign out"
              : "Sign in with GitHub"
        }}
      </button>
    </div>
  </div>
</template>
