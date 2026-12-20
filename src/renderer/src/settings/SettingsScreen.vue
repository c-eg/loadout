<script setup lang="ts">
import {
  computed,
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
import { useLoadoutBridge, type GitHubAccess } from "../loadout-bridge";
import { handOffLostFocus } from "../focus-handoff";
import { focusScreenHeading } from "../screen-heading";
import { useToasts } from "../toasts";
import GeneralPanel from "./GeneralPanel.vue";
import AppearancePanel from "./AppearancePanel.vue";
import UpdateSettingsPanel from "./UpdateSettingsPanel.vue";

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ accountChanged: []; returnToLibrary: [] }>();
const heading = useTemplateRef("heading");
const gitHubHeading = useTemplateRef("gitHubHeading");
const gitHubPanel = useTemplateRef("gitHubPanel");
const accountAction = useTemplateRef("accountAction");
const bridge = useLoadoutBridge();
const { notify, dismiss, getToast } = useToasts();
const generalPanel = useTemplateRef("generalPanel");
const appearancePanel = useTemplateRef("appearancePanel");
const updateSettingsPanel = useTemplateRef("updateSettingsPanel");
type State =
  | GitHubStatus
  | {
      kind: "loading" | "starting" | "signing-out" | "cancelling";
    };
const state = shallowRef<State>({ kind: "loading" });
const gitHubAccess = computed<GitHubAccess | undefined>(() => {
  switch (state.value.kind) {
    case "signed-in":
      return "signed-in";
    case "unavailable":
    case "storage-error":
      return "unavailable";
    case "signed-out":
    case "pending":
    case "reauthorize":
    case "expired":
    case "denied":
      return "signed-out";
    default:
      return undefined;
  }
});
const fromLibrary = shallowRef(false);
watch([() => props.visible, () => state.value.kind], ([visible, kind]) => {
  if (
    kind === "cancelling" ||
    kind === "signing-out" ||
    (!visible && kind !== "pending" && kind !== "starting")
  )
    fromLibrary.value = false;
});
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

// The rate-limit notice stays open for Retry. Respect the shell's scroll
// padding when the panel expands or another notice joins the stack.
function revealApproval() {
  const focused = document.activeElement;
  if (
    !props.visible ||
    state.value.kind !== "pending" ||
    !focused ||
    !gitHubPanel.value?.contains(focused)
  )
    return;
  gitHubPanel.value.scrollIntoView?.({ block: "nearest" });
  // At high zoom the whole panel may not fit.
  focused.scrollIntoView?.({ block: "nearest" });
}

watch(
  () => state.value.kind,
  async () => {
    await handOffLostFocus(gitHubPanel.value, () => {
      if (accountAction.value) accountAction.value.focus();
      else focusScreenHeading(gitHubHeading.value);
    });
    revealApproval();
  }
);

// Scrolling on pointer focus can move a button between press and release.
function revealKeyboardFocus({ target }: FocusEvent) {
  if (target instanceof HTMLElement && target.matches(":focus-visible"))
    target.scrollIntoView?.({ block: "nearest" });
}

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
        // A renewable session can outlast the browser's signed 32-bit timer.
        Math.min(2 ** 31 - 1, Math.max(0, status.expiresAt - Date.now()))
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
  generalPanel.value?.reload();
  appearancePanel.value?.reload();
  updateSettingsPanel.value?.reload();
}
function signInFromLibrary() {
  fromLibrary.value = true;
  focusScreenHeading(gitHubHeading.value);
  // Resuming an existing code won't trigger the sign-in state watcher.
  if (state.value.kind === "pending") return revealApproval();
  if (gitHubAccess.value === "signed-out") start();
}
function focusHeading() {
  focusScreenHeading(heading.value);
}
defineExpose({
  revisit,
  signInFromLibrary,
  focusHeading,
  revealApproval,
  gitHubAccess,
});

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
    <GeneralPanel
      v-if="bridge.platform === 'win32'"
      ref="generalPanel"
      :visible="visible"
    />
    <AppearancePanel ref="appearancePanel" :visible="visible" />
    <UpdateSettingsPanel ref="updateSettingsPanel" :visible="visible" />
    <section
      ref="gitHubPanel"
      class="settings-panel github-panel"
      @focusin="revealKeyboardFocus"
      aria-labelledby="github-heading"
    >
      <div class="github-row">
        <div class="github-summary">
          <div class="github-title">
            <h2 ref="gitHubHeading" id="github-heading">
              <OutlineIcon name="branch" /> GitHub
            </h2>
            <strong v-if="state.kind === 'signed-in'"
              >Signed in as @{{ state.login }}</strong
            >
            <span v-else-if="state.kind === 'pending'"
              >Waiting for GitHub approval…</span
            >
            <span
              v-else-if="
                state.kind === 'starting' ||
                state.kind === 'cancelling' ||
                state.kind === 'signing-out'
              "
              >{{ progress[state.kind] }}</span
            >
          </div>
          <LoadingSkeleton
            v-if="state.kind === 'loading'"
            shape="github"
            :visible="visible"
          />
          <template v-else-if="state.kind === 'signed-out'">
            <p>
              Public repositories work without signing in. Sign in for private
              repositories and higher request limits.
            </p>
            <details>
              <summary>GitHub request limits</summary>
              <p>
                Signing in raises the usual GitHub API limit from 60 to 5,000
                requests per hour.
              </p>
            </details>
          </template>
          <template v-else-if="state.kind === 'signed-in'">
            <p>Signing out keeps your Managed Skills on this computer.</p>
            <details>
              <summary>Private repository access</summary>
              <p>
                Both you and the Loadout GitHub App need access to read a
                private repository.
              </p>
            </details>
          </template>
          <p
            v-else-if="
              state.kind === 'unavailable' || state.kind === 'storage-error'
            "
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
            Your code expired.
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
        </div>
        <div
          v-if="state.kind === 'signed-in' || state.kind === 'storage-error'"
          class="github-account-actions"
        >
          <button
            v-if="fromLibrary && state.kind === 'signed-in'"
            ref="accountAction"
            type="button"
            class="primary-button"
            @click="emit('returnToLibrary')"
          >
            Return to Library
          </button>
          <button
            type="button"
            class="secondary-button github-quiet"
            @click="signOut"
          >
            Sign out
          </button>
        </div>
        <button
          v-else-if="state.kind === 'starting'"
          ref="accountAction"
          type="button"
          class="secondary-button github-quiet"
          @click="cancel"
        >
          Cancel
        </button>
        <button
          v-else-if="state.kind === 'pending'"
          type="button"
          class="secondary-button github-quiet"
          @click="cancel"
        >
          Cancel
        </button>
        <button
          v-else-if="
            state.kind !== 'loading' &&
            state.kind !== 'signing-out' &&
            state.kind !== 'cancelling'
          "
          ref="accountAction"
          type="button"
          class="primary-button"
          @click="start"
        >
          {{
            state.kind === "expired" ? "Get new code" : "Sign in with GitHub"
          }}
        </button>
      </div>
      <div v-if="state.kind === 'pending'" class="github-approval">
        <div class="github-actions">
          <div class="github-code">
            <code>{{ state.userCode }}</code>
            <button
              ref="accountAction"
              type="button"
              class="secondary-button"
              @click="copyCode"
            >
              <OutlineIcon
                :name="
                  getToast('github-copy')?.kind === 'success'
                    ? 'success'
                    : 'copy'
                "
              />
              Copy code
            </button>
          </div>
          <button
            type="button"
            class="primary-button"
            aria-label="Open GitHub in browser"
            @click="openGitHub"
          >
            <span
              >Open GitHub<span class="github-browser-label">
                in browser</span
              ></span
            >
            <OutlineIcon name="external-link" />
          </button>
        </div>
        <p>
          Enter this one-time code only at
          <strong>github.com/login/device</strong>. Check the app name and
          permissions before you approve.
        </p>
      </div>
    </section>
  </div>
</template>
