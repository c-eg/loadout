<script setup lang="ts">
import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import { version } from "../../../../package.json";
import type { GitHubStatus } from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import OutlineIcon from "../icons/OutlineIcon.vue";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useLoadoutBridge } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import AppearancePanel from "./AppearancePanel.vue";
import UpdateSettingsPanel from "./UpdateSettingsPanel.vue";

const emit = defineEmits<{ accountChanged: [] }>();
const heading = useTemplateRef("heading");
const gitHubHeading = useTemplateRef("gitHubHeading");
const gitHubPanel = useTemplateRef("gitHubPanel");
const accountAction = useTemplateRef("accountAction");
const bridge = useLoadoutBridge();
const appearancePanel = useTemplateRef("appearancePanel");
const updateSettingsPanel = useTemplateRef("updateSettingsPanel");
type State =
  | GitHubStatus
  | {
      kind: "loading" | "starting" | "signing-out" | "cancelling" | "cancelled";
    };
const state = shallowRef<State>({ kind: "loading" });
const feedback = ref("");
let timer: number | undefined;
let revision = 0;

watch(
  () => state.value.kind,
  async () => {
    const focused = document.activeElement;
    if (!focused || !gitHubPanel.value?.contains(focused)) return;
    await nextTick();
    if (focused.isConnected || document.activeElement !== document.body) return;
    if (accountAction.value) accountAction.value.focus();
    else focusScreenHeading(gitHubHeading.value);
  }
);

async function update(operation: () => Promise<State>) {
  const current = ++revision;
  window.clearTimeout(timer);
  try {
    const status = await operation();
    if (current !== revision) return;
    const changed =
      state.value.kind === "signing-out" ||
      (state.value.kind === "signed-in") !== (status.kind === "signed-in");
    state.value = status;
    if (changed) emit("accountChanged");
    if (status.kind === "pending") {
      timer = window.setTimeout(
        () => void update(bridge.pollGitHubSignIn),
        status.retryAfterMs
      );
    } else if (status.kind === "signed-in" && status.expiresAt !== undefined) {
      timer = window.setTimeout(
        refreshAccount,
        Math.max(0, status.expiresAt - Date.now())
      );
    }
  } catch (error) {
    if (current !== revision) return;
    if (state.value.kind === "signing-out") emit("accountChanged");
    state.value = {
      kind:
        state.value.kind === "signing-out" ? "storage-error" : "unavailable",
      message: messageOf(error),
    };
  }
}

function refreshAccount() {
  if (state.value.kind === "signed-in") void update(bridge.getGitHubStatus);
}
// Shown again: another screen may have found that GitHub revoked access, and
// reads that failed may work now.
function revisit() {
  refreshAccount();
  appearancePanel.value?.reload();
  updateSettingsPanel.value?.reload();
}
function signInFromLibrary() {
  focusScreenHeading(gitHubHeading.value);
  if (
    ["signed-out", "reauthorize", "cancelled", "denied", "expired"].includes(
      state.value.kind
    )
  )
    start();
}
function focusHeading() {
  focusScreenHeading(heading.value);
}
defineExpose({ revisit, signInFromLibrary, focusHeading });

onMounted(() => {
  window.addEventListener("focus", refreshAccount);
  void update(bridge.getGitHubStatus);
});

onBeforeUnmount(() => {
  window.removeEventListener("focus", refreshAccount);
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

async function codeAction(
  operation: () => Promise<void>,
  success: string,
  fallback: string
) {
  try {
    await operation();
    feedback.value = success;
  } catch {
    feedback.value = fallback;
  }
}

function copyCode() {
  return codeAction(
    bridge.copyGitHubCode,
    "Code copied.",
    "Select the code to copy it manually."
  );
}

function openGitHub() {
  return codeAction(
    bridge.openGitHubVerification,
    "Enter the code in your browser.",
    "Open github.com/login/device in your browser."
  );
}
</script>

<template>
  <div class="settings-screen">
    <div class="screen-header">
      <h1 ref="heading">Settings</h1>
      <small class="app-version">Loadout v{{ version }}</small>
    </div>
    <AppearancePanel ref="appearancePanel" />
    <UpdateSettingsPanel ref="updateSettingsPanel" />
    <section
      ref="gitHubPanel"
      class="settings-panel"
      aria-labelledby="github-heading"
    >
      <h2 ref="gitHubHeading" id="github-heading">GitHub</h2>
      <LoadingSkeleton v-if="state.kind === 'loading'" shape="github"
        >Checking sign-in…</LoadingSkeleton
      >
      <p v-else-if="state.kind === 'signing-out'" role="status">Signing out…</p>
      <template
        v-else-if="state.kind === 'signed-in' || state.kind === 'storage-error'"
      >
        <template v-if="state.kind === 'signed-in'">
          <strong role="status">Signed in as @{{ state.login }}</strong>
          <p class="screen-intro">
            To read a private repository, both you and the Loadout GitHub App
            need access. Signing out keeps your Managed Skills on this computer.
          </p>
        </template>
        <p v-else role="alert" class="error-message">{{ state.message }}</p>
        <div class="github-actions">
          <button
            ref="accountAction"
            class="secondary-button"
            type="button"
            @click="signOut"
          >
            Sign out
          </button>
        </div>
      </template>
      <p v-else-if="state.kind === 'cancelling'" role="status">Cancelling…</p>
      <div v-else-if="state.kind === 'starting'" class="github-actions">
        <p role="status">Requesting a one-time code…</p>
        <button
          ref="accountAction"
          type="button"
          class="secondary-button"
          @click="cancel"
        >
          Cancel
        </button>
      </div>
      <template v-else-if="state.kind === 'pending'">
        <strong>Waiting for GitHub approval…</strong>
        <p>
          Enter this one-time code only at
          <strong>github.com/login/device</strong>. Check the app name and
          permissions before you approve.
        </p>
        <div class="github-actions">
          <code class="github-code">{{ state.userCode }}</code>
          <button type="button" class="secondary-button" @click="copyCode">
            Copy code
          </button>
          <span role="status" class="inline-feedback">{{ feedback }}</span>
        </div>
        <div class="github-actions">
          <button
            ref="accountAction"
            type="button"
            class="primary-button"
            @click="openGitHub"
          >
            Open GitHub in browser
            <OutlineIcon name="external-link" />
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
          <button
            ref="accountAction"
            type="button"
            class="primary-button"
            @click="start"
          >
            Sign in with GitHub
          </button>
        </div>
      </template>
    </section>
  </div>
</template>
