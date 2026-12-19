<script setup lang="ts">
import {
  onBeforeUnmount,
  onMounted,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import { version } from "../../../../package.json";
import type { GitHubStatus } from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import OutlineIcon from "../icons/OutlineIcon.vue";
import LoadingSkeleton from "../LoadingSkeleton.vue";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { handOffLostFocus } from "../focus-handoff";
import { focusScreenHeading } from "../screen-heading";
import { useToasts } from "../toasts";
import AppearancePanel from "./AppearancePanel.vue";
import UpdateSettingsPanel from "./UpdateSettingsPanel.vue";

defineProps<{ visible: boolean }>();
const emit = defineEmits<{ accountChanged: [] }>();
const heading = useTemplateRef("heading");
const gitHubHeading = useTemplateRef("gitHubHeading");
const gitHubPanel = useTemplateRef("gitHubPanel");
const accountAction = useTemplateRef("accountAction");
const bridge = useLoadoutBridge();
const { notify, dismiss } = useToasts();
const appearancePanel = useTemplateRef("appearancePanel");
const updateSettingsPanel = useTemplateRef("updateSettingsPanel");
type State =
  | GitHubStatus
  | {
      kind: "loading" | "starting" | "signing-out" | "cancelling";
    };
const state = shallowRef<State>({ kind: "loading" });
const announceAccount = useAnnouncement();
const progress = {
  starting: "Requesting a one-time code…",
  cancelling: "Cancelling…",
  "signing-out": "Signing out…",
};
// Polls can return the same pending code many times. Announce its arrival
// once, without copying the code into another part of the document.
watch(
  () => state.value.kind,
  (kind, previous) => {
    if (kind === "starting" || kind === "cancelling" || kind === "signing-out")
      announceAccount(progress[kind]);
    else if (kind === "pending")
      announceAccount("Your GitHub one-time code is ready.");
    else if (kind === "signed-in" && previous !== "loading")
      announceAccount("Signed in to GitHub.");
    else if (kind === "signed-out" && previous === "signing-out")
      announceAccount("Signed out of GitHub.");
    else announceAccount();
  }
);
let timer: number | undefined;
let revision = 0;

watch(
  () => state.value.kind,
  () =>
    handOffLostFocus(gitHubPanel.value, () => {
      if (accountAction.value) accountAction.value.focus();
      else focusScreenHeading(gitHubHeading.value);
    })
);

async function update(operation: () => Promise<State>) {
  const current = ++revision;
  window.clearTimeout(timer);
  try {
    const status = await operation();
    if (current !== revision) return;
    if (state.value.kind === "cancelling" && status.kind === "signed-out")
      notify({
        id: "github-cancel",
        kind: "info",
        message: "Sign-in cancelled.",
      });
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
    ["signed-out", "reauthorize", "denied", "expired"].includes(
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
  dismiss("github-cancel");
  void update(bridge.startGitHubSignIn);
}

function cancel() {
  state.value = { kind: "cancelling" };
  void update(async () => {
    await bridge.cancelGitHubSignIn();
    return bridge.getGitHubStatus();
  });
}

function signOut() {
  state.value = { kind: "signing-out" };
  void update(async () => {
    await bridge.signOutOfGitHub();
    return bridge.getGitHubStatus();
  });
}

function useCodeActionToast(
  id: "github-copy" | "github-open",
  operation: () => Promise<void>,
  success: string,
  fallback: string
) {
  let latest = 0;
  watch(
    () => state.value.kind,
    (_, previous) => {
      if (previous !== "pending") return;
      latest++;
      dismiss(id);
    }
  );
  return async () => {
    const click = ++latest;
    try {
      await operation();
      if (click === latest) notify({ id, kind: "success", message: success });
    } catch {
      if (click === latest) notify({ id, kind: "warning", message: fallback });
    }
  };
}

const copyCode = useCodeActionToast(
  "github-copy",
  bridge.copyGitHubCode,
  "Code copied.",
  "Select the code to copy it manually."
);

const openGitHub = useCodeActionToast(
  "github-open",
  bridge.openGitHubVerification,
  "Enter the code in your browser.",
  "Open github.com/login/device in your browser."
);
</script>

<template>
  <div class="settings-screen">
    <div class="screen-header">
      <h1 ref="heading">Settings</h1>
      <small class="app-version">Loadout v{{ version }}</small>
    </div>
    <AppearancePanel ref="appearancePanel" :visible="visible" />
    <UpdateSettingsPanel ref="updateSettingsPanel" :visible="visible" />
    <section
      ref="gitHubPanel"
      class="settings-panel"
      aria-labelledby="github-heading"
    >
      <h2 ref="gitHubHeading" id="github-heading">GitHub</h2>
      <LoadingSkeleton
        v-if="state.kind === 'loading'"
        shape="github"
        :visible="visible"
      />
      <p v-else-if="state.kind === 'signing-out'">{{ progress[state.kind] }}</p>
      <template
        v-else-if="state.kind === 'signed-in' || state.kind === 'storage-error'"
      >
        <template v-if="state.kind === 'signed-in'">
          <strong>Signed in as @{{ state.login }}</strong>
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
      <p v-else-if="state.kind === 'cancelling'">{{ progress[state.kind] }}</p>
      <div v-else-if="state.kind === 'starting'" class="github-actions">
        <p>{{ progress.starting }}</p>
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
