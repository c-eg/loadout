import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  shallowRef,
  watch,
  type InjectionKey,
} from "vue";
import { messageOf } from "../../../shared/error-message";
import type { GitHubStatus } from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { useToasts } from "../toasts";

export type AccountState =
  | GitHubStatus
  // Something went wrong this time, unlike "unavailable". Trying again can work.
  | { kind: "failed"; message: string }
  | { kind: "loading" | "starting" | "signing-out" | "cancelling" };

function createGitHubAccount(changed: () => void) {
  const bridge = useLoadoutBridge();
  const { notify } = useToasts();
  const announce = useAnnouncement();
  const state = shallowRef<AccountState>({ kind: "loading" });
  // Sign-in opens over whatever the user was doing, so they never lose it. The
  // note says what happens there afterwards.
  const signingIn = shallowRef<{ note: string }>();

  const access = computed(() => {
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
      case "failed":
        return "signed-out";
      default:
        return undefined;
    }
  });

  let timer: number | undefined;
  let revision = 0;

  async function update(operation: () => Promise<GitHubStatus>) {
    const current = ++revision;
    window.clearTimeout(timer);
    try {
      const status = await operation();
      if (current !== revision) return;
      const accountChanged =
        state.value.kind === "signing-out" ||
        (state.value.kind === "signed-in") !== (status.kind === "signed-in");
      state.value = status;
      if (accountChanged) changed();
      if (status.kind === "pending") {
        timer = window.setTimeout(
          () => void update(bridge.pollGitHubSignIn),
          status.retryAfterMs
        );
      } else if (
        status.kind === "signed-in" &&
        status.expiresAt !== undefined
      ) {
        timer = window.setTimeout(
          refresh,
          // A renewable session can outlast the browser's signed 32-bit timer.
          Math.min(2 ** 31 - 1, Math.max(0, status.expiresAt - Date.now()))
        );
      }
    } catch (error) {
      if (current !== revision) return;
      if (state.value.kind === "signing-out") changed();
      state.value = {
        kind: state.value.kind === "signing-out" ? "storage-error" : "failed",
        message: messageOf(error),
      };
    }
  }

  // GitHub may have revoked access since the last request, or a failed one may
  // work by now. The dialog has its own way to try again.
  function refresh() {
    const { kind } = state.value;
    if (kind === "signed-in" || (kind === "failed" && !signingIn.value))
      void update(bridge.getGitHubStatus);
  }

  function start() {
    state.value = { kind: "starting" };
    void update(bridge.startGitHubSignIn);
  }

  function signIn(note = "") {
    signingIn.value = { note };
    if (state.value.kind !== "pending" && state.value.kind !== "starting")
      start();
  }

  // Whatever went wrong in the dialog ends with it.
  function closeSignIn() {
    signingIn.value = undefined;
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

  watch(state, (current, previous) => {
    if (current.kind === "signed-in" && signingIn.value) {
      signingIn.value = undefined;
      notify({
        id: "github-account",
        kind: "success",
        message: `Signed in to GitHub as @${current.login}.`,
      });
    }
    if (current.kind === "signing-out") announce("Signing out…");
    else if (current.kind === "signed-out" && previous.kind === "signing-out")
      announce("Signed out of GitHub.");
    else announce();
  });

  onMounted(() => {
    window.addEventListener("focus", refresh);
    void update(bridge.getGitHubStatus);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("focus", refresh);
    revision++;
    window.clearTimeout(timer);
    if (state.value.kind === "starting" || state.value.kind === "pending")
      void bridge.cancelGitHubSignIn();
  });

  return {
    state,
    access,
    signingIn,
    refresh,
    start,
    signIn,
    closeSignIn,
    signOut,
  };
}

export type GitHubAccountStore = ReturnType<typeof createGitHubAccount>;
const accountKey: InjectionKey<GitHubAccountStore> = Symbol("github-account");

export function provideGitHubAccount(changed: () => void): GitHubAccountStore {
  const account = createGitHubAccount(changed);
  provide(accountKey, account);
  return account;
}

export function useGitHubAccount(): GitHubAccountStore {
  const account = inject(accountKey);
  if (!account) throw new Error("The GitHub account has not been provided.");
  return account;
}
