<script setup lang="ts">
import { computed, useTemplateRef, watch } from "vue";
import { oldestGitHubCliVersion } from "../../../shared/github-cli";
import { handOffLostFocus } from "../focus-handoff";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useGitHubConnection } from "./github-connection";
import GitHubSetup from "./GitHubSetup.vue";
import { isSetup } from "./setup-guidance";

defineProps<{ visible: boolean }>();
const { state, connect, retry, disconnect, refresh } = useGitHubConnection();
const panel = useTemplateRef("panel");

const status = computed(() =>
  "status" in state.value ? state.value.status : undefined
);
const setup = computed(() =>
  status.value && isSetup(status.value) ? status.value : undefined
);
const problem = computed(() =>
  "problem" in state.value ? state.value.problem : undefined
);
const is = (kind: typeof state.value.kind) => state.value.kind === kind;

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
      <GitHubSetup v-if="setup" :setup="setup" />
      <div v-else-if="status?.kind === 'connected'" class="set-label">
        <b>Connected to GitHub CLI as @{{ status.login }}</b>
      </div>
      <div v-else-if="status?.kind === 'needs-attention'" class="set-label">
        <b>@{{ status.login }} needs attention</b>
      </div>
      <b v-else-if="!status" class="set-label"
        >Couldn’t look for a connection</b
      >
      <div v-else class="set-label">
        <b>Not connected</b>
        <p v-if="status.kind === 'unavailable'" class="small muted">
          This copy of Loadout uses test data in place of GitHub.
        </p>
        <p v-else class="small muted">
          GitHub CLI {{ oldestGitHubCliVersion }} or later lets Loadout read
          your private repositories, and raises GitHub’s limit from 60 to 5,000
          requests an hour.
        </p>
      </div>

      <button
        v-if="is('load-failed')"
        type="button"
        class="secondary-button"
        @click="refresh"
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
        {{ is("retrying") ? "Retrying…" : "Retry" }}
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
    <p
      v-if="status?.kind === 'needs-attention'"
      role="alert"
      class="error-message"
    >
      {{ status.message }}
    </p>
    <p v-if="problem" role="alert" class="error-message">{{ problem }}</p>
  </div>
</template>
