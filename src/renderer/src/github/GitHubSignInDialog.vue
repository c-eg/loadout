<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import { useModalDialog, wrapTab } from "../dialogs/modal-state";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLoadoutBridge } from "../loadout-bridge";
import { useGitHubAccount } from "./github-account";

const bridge = useLoadoutBridge();
const { state, signingIn, start, closeSignIn } = useGitHubAccount();
const titleId = useId();
const helpId = useId();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
useModalDialog(dialog);

const failure = computed(() => {
  switch (state.value.kind) {
    case "expired":
      return "Your code expired.";
    case "denied":
      return "GitHub sign-in was denied. You can try again.";
    case "failed":
    case "unavailable":
    case "storage-error":
      return state.value.message;
    default:
      return "";
  }
});

// The rest of the page is inert while this dialog is open, so it speaks for
// itself. A live region is only heard if it is on the page before its words.
const listening = ref(false);
let frame = requestAnimationFrame(() => {
  frame = requestAnimationFrame(() => {
    listening.value = true;
  });
});
onBeforeUnmount(() => cancelAnimationFrame(frame));
const copied = ref("");
const status = computed(() => {
  if (!listening.value) return "";
  if (state.value.kind === "starting") return "Getting a code from GitHub…";
  if (state.value.kind === "pending")
    return copied.value || "Waiting for approval…";
  return "";
});

let attempt = 0;
async function copyAndOpen() {
  const current = ++attempt;
  const problems: string[] = [];
  await bridge
    .copyGitHubCode()
    .catch(() => problems.push("Select the code to copy it yourself."));
  await bridge
    .openGitHubVerification()
    .catch(() =>
      problems.push("Open github.com/login/device in your browser.")
    );
  if (current !== attempt || state.value.kind !== "pending") return;
  copied.value = problems.length
    ? problems.join(" ")
    : "Code copied. Waiting for approval…";
}

// Keep the keyboard on each step's main button, or on Cancel without one.
const action = useTemplateRef("action");
const cancel = useTemplateRef("cancel");
watch(
  () => state.value.kind,
  async () => {
    copied.value = "";
    await nextTick();
    (action.value ?? cancel.value)?.focus();
  }
);
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    :aria-describedby="helpId"
    @cancel.prevent="closeSignIn"
    @keydown.tab="wrapTab"
  >
    <h2 :id="titleId" class="dialog-title">Sign in to GitHub</h2>
    <p :id="helpId" class="muted">
      Enter this code on GitHub to let Loadout read private repositories.
    </p>
    <p v-if="failure" role="alert" class="error-message">{{ failure }}</p>
    <code
      v-if="state.kind === 'pending'"
      class="device-code"
      aria-label="One-time code"
      >{{ state.userCode }}</code
    >
    <button
      v-if="state.kind === 'pending'"
      ref="action"
      type="button"
      class="primary-button wide"
      @click="copyAndOpen"
    >
      Copy code and open GitHub
      <OutlineIcon name="external-link" />
    </button>
    <button
      v-else-if="failure"
      ref="action"
      type="button"
      class="primary-button wide"
      @click="start"
    >
      {{ state.kind === "expired" ? "Get a new code" : "Try again" }}
    </button>
    <p v-if="state.kind === 'pending'" class="small muted">
      Only enter it at <strong>github.com/login/device</strong>, and check the
      app name before you approve.
    </p>
    <p v-if="signingIn?.note" class="small muted">{{ signingIn.note }}</p>
    <div class="sign-in-foot">
      <p class="small muted" aria-live="polite">{{ status }}</p>
      <button
        ref="cancel"
        type="button"
        class="secondary-button"
        autofocus
        @click="closeSignIn"
      >
        Cancel
      </button>
    </div>
  </dialog>
</template>
