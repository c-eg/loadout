<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import type { GitHubStatus } from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useLoadoutBridge } from "../loadout-bridge";

const bridge = useLoadoutBridge();
type State =
  | GitHubStatus
  | {
      kind: "loading" | "starting" | "signing-out" | "cancelling" | "cancelled";
    };
const state = shallowRef<State>({ kind: "loading" });
const feedback = ref("");
let timer: number | undefined;
let revision = 0;

async function update(operation: () => Promise<State>) {
  const current = ++revision;
  window.clearTimeout(timer);
  try {
    const status = await operation();
    if (current !== revision) return;
    state.value = status;
    if (status.kind === "pending") {
      timer = window.setTimeout(
        () => void update(bridge.pollGitHubSignIn),
        status.retryAfterMs
      );
    }
  } catch (error) {
    if (current !== revision) return;
    state.value = {
      kind:
        state.value.kind === "signing-out" ? "storage-error" : "unavailable",
      message: messageOf(error),
    };
  }
}

onMounted(() => update(bridge.getGitHubStatus));

onBeforeUnmount(() => {
  revision++;
  window.clearTimeout(timer);
  if (state.value.kind === "starting" || state.value.kind === "pending") {
    void bridge.cancelGitHubSignIn();
  }
});

function start() {
  state.value = { kind: "starting" };
  feedback.value = "";
  void update(bridge.startGitHubSignIn);
}

function cancel() {
  state.value = { kind: "cancelling" };
  void update(async () => {
    await bridge.cancelGitHubSignIn();
    const status = await bridge.getGitHubStatus();
    return status.kind === "signed-out" ? { kind: "cancelled" } : status;
  });
}

function signOut() {
  state.value = { kind: "signing-out" };
  void update(async () => {
    await bridge.signOutOfGitHub();
    return bridge.getGitHubStatus();
  });
}

async function codeAction(action: "copy" | "open") {
  try {
    if (action === "copy") {
      await bridge.copyGitHubCode();
      feedback.value = "Code copied.";
    } else {
      await bridge.openGitHubVerification();
      feedback.value = "Enter the code in your browser.";
    }
  } catch {
    feedback.value =
      action === "copy"
        ? "Select the code to copy it manually."
        : "Open github.com/login/device in your browser.";
  }
}
</script>

<template>
  <div class="settings-screen">
    <h1>Settings</h1>
    <section class="github-account" aria-labelledby="github-heading">
      <h2 id="github-heading">GitHub</h2>
      <p v-if="state.kind === 'loading'" role="status">Checking sign-in…</p>
      <p v-else-if="state.kind === 'signing-out'" role="status">Signing out…</p>
      <template
        v-else-if="state.kind === 'signed-in' || state.kind === 'storage-error'"
      >
        <template v-if="state.kind === 'signed-in'">
          <strong role="status">Signed in as @{{ state.login }}</strong>
          <p class="screen-intro">
            To read a private repository, both you and the Loadout GitHub App
            need access. Signing out keeps installed Skills on this computer.
          </p>
        </template>
        <p v-else role="alert" class="error-message">{{ state.message }}</p>
        <div class="github-actions">
          <button class="secondary-button" type="button" @click="signOut">
            Sign out
          </button>
        </div>
      </template>
      <p v-else-if="state.kind === 'cancelling'" role="status">Cancelling…</p>
      <div v-else-if="state.kind === 'starting'" class="github-actions">
        <p role="status">Requesting a one-time code…</p>
        <button type="button" class="secondary-button" @click="cancel">
          Cancel
        </button>
      </div>
      <template v-else-if="state.kind === 'pending'">
        <strong>Waiting for GitHub approval…</strong>
        <p>
          Enter this one-time code only at <b>github.com/login/device</b>. Check
          the app name and permissions before you approve.
        </p>
        <div class="github-actions">
          <code class="github-code">{{ state.userCode }}</code>
          <button
            type="button"
            class="secondary-button"
            @click="codeAction('copy')"
          >
            Copy code
          </button>
          <span role="status" class="status-message">{{ feedback }}</span>
        </div>
        <div class="github-actions">
          <button
            type="button"
            class="primary-button"
            @click="codeAction('open')"
          >
            Open GitHub in browser
          </button>
          <button type="button" class="secondary-button" @click="cancel">
            Cancel
          </button>
        </div>
      </template>
      <template v-else>
        <strong>Not signed in</strong>
        <p class="screen-intro">
          Public repositories work without signing in. Sign in to read private
          repositories and raise the usual GitHub API limit from 60 to 5,000
          requests per hour.
        </p>
        <p
          v-if="state.kind === 'unavailable'"
          role="alert"
          class="error-message"
        >
          {{ state.message }}
        </p>
        <p v-else-if="state.kind === 'cancelled'" role="status">
          Sign-in cancelled.
        </p>
        <p
          v-else-if="state.kind === 'expired'"
          role="alert"
          class="error-message"
        >
          Your code expired. Start sign-in again to get a new code.
        </p>
        <p
          v-else-if="state.kind === 'denied'"
          role="alert"
          class="error-message"
        >
          GitHub sign-in was denied. You can try again.
        </p>
        <p
          v-else-if="state.kind === 'reauthorize'"
          role="alert"
          class="error-message"
        >
          Your GitHub authorization expired or was revoked. Sign in again to
          access private repositories.
        </p>
        <div class="github-actions">
          <button type="button" class="primary-button" @click="start">
            Sign in with GitHub
          </button>
        </div>
      </template>
    </section>
  </div>
</template>
