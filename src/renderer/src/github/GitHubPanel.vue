<script setup lang="ts">
import gitHubLogo from "@lobehub/icons-static-svg/icons/github.svg";
import { computed, useTemplateRef, watch } from "vue";
import { oldestGitHubCliVersion } from "../../../shared/github-cli";
import { handOffLostFocus } from "../focus-handoff";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useGitHubConnection } from "./github-connection";
import GitHubSetup from "./GitHubSetup.vue";
import LoginCommand from "./LoginCommand.vue";
import { describeSetup, titleOf } from "./setup-guidance";

defineProps<{ visible: boolean }>();
const { state, connect, retry, disconnect, retryLoad } = useGitHubConnection();
const panel = useTemplateRef("panel");

const status = computed(() =>
  "status" in state.value ? state.value.status : undefined
);
const title = computed(() => titleOf(status.value));
const setup = computed(() => status.value && describeSetup(status.value));
const problem = computed(() =>
  "problem" in state.value ? state.value.problem : undefined
);

function is(kind: typeof state.value.kind) {
  return state.value.kind === kind;
}

// The button the user pressed can go away.
watch(state, () =>
  handOffLostFocus(panel.value, () =>
    panel.value?.querySelector<HTMLElement>(".set-row > button")?.focus()
  )
);
</script>

<template>
  <div ref="panel" class="card">
    <LoadingSkeleton v-if="is('loading')" shape="github" :visible="visible" />
    <div v-else class="set-row">
      <div class="set-label">
        <b class="github-title">
          <img class="tool-icon monochrome" :src="gitHubLogo" alt="" />
          {{ title }}
        </b>
        <GitHubSetup v-if="setup" :setup="setup" />
        <p v-else-if="status?.kind === 'unavailable'" class="small muted">
          This copy of Loadout uses test data in place of GitHub.
        </p>
        <p v-else-if="status?.kind === 'disconnected'" class="small muted">
          GitHub CLI {{ oldestGitHubCliVersion }} or later lets Loadout read
          your private repositories, and raises GitHub’s limit from 60 to 5,000
          requests an hour.
        </p>
      </div>

      <button
        v-if="is('load-failed')"
        type="button"
        class="secondary-button"
        @click="retryLoad"
      >
        Try again
      </button>
      <button
        v-else-if="setup || status?.kind === 'disconnected'"
        type="button"
        class="secondary-button"
        :aria-disabled="is('connecting') || undefined"
        @click="connect"
      >
        <template v-if="is('connecting')">Connecting…</template>
        <template v-else-if="setup">Try again</template>
        <template v-else>Connect GitHub CLI</template>
      </button>
      <button
        v-if="status?.kind === 'needs-attention'"
        type="button"
        class="secondary-button"
        :aria-disabled="!is('ready') || undefined"
        @click="retry"
      >
        {{ is("retrying") ? "Trying again…" : "Try again" }}
      </button>
      <button
        v-if="status && 'login' in status"
        type="button"
        class="secondary-button"
        :aria-disabled="is('disconnecting') || undefined"
        @click="disconnect"
      >
        {{ is("disconnecting") ? "Disconnecting…" : "Disconnect" }}
      </button>
    </div>
    <div
      v-if="status?.kind === 'needs-attention'"
      role="alert"
      class="error-message"
    >
      <p>{{ status.message }}</p>
      <LoginCommand v-if="status.signIn" />
    </div>
    <p v-if="problem" role="alert" class="error-message">{{ problem }}</p>
  </div>
</template>
