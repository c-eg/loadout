import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  shallowRef,
  type InjectionKey,
} from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  GitHubCliSetup,
  GitHubStatus,
} from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { useToasts } from "../toasts";
import { describeSetup } from "./setup-guidance";

type Known = GitHubStatus | GitHubCliSetup;

const connectedToast = "github-connection";
const progress = {
  connecting: "Connecting to GitHub CLI…",
  retrying: "Connecting to GitHub CLI…",
  disconnecting: "Disconnecting…",
};
type Change = keyof typeof progress;

export type ConnectionState =
  | { kind: "loading" }
  | { kind: "load-failed"; problem: string }
  // The problem is with the last thing the user tried.
  | { kind: "ready"; status: Known; problem?: string }
  // Still shows what was there before.
  | { kind: Change; status: Known };

function loginOf(state: ConnectionState): string | undefined {
  return "status" in state && "login" in state.status
    ? state.status.login
    : undefined;
}

interface Shell {
  // Another account has a request allowance of its own.
  accountChanged(): void;
  openSettings(): void;
}

function createGitHubConnection({ accountChanged, openSettings }: Shell) {
  const bridge = useLoadoutBridge();
  const { notify, dismiss } = useToasts();
  const announce = useAnnouncement();
  const state = shallowRef<ConnectionState>({ kind: "loading" });

  let revision = 0;

  // Undefined if the user has done something else by the time it answers.
  async function settle(answer: Promise<ConnectionState>) {
    const current = ++revision;
    const next = await answer;

    if (current !== revision) {
      return undefined;
    }

    const previous = loginOf(state.value);
    state.value = next;

    if (next.kind !== "ready" || next.status.kind !== "connected") {
      dismiss(connectedToast);
    }

    if (loginOf(next) !== previous) {
      accountChanged();
    }

    return next;
  }

  function read() {
    return settle(
      bridge.getGitHubStatus().then(
        (status) => ({ kind: "ready", status }),
        (error) => ({ kind: "load-failed", problem: messageOf(error) })
      )
    );
  }

  function retryLoad() {
    if (state.value.kind === "load-failed") {
      void read();
    }
  }

  async function change(
    kind: Change,
    operation: () => Promise<Known>,
    finished: (status: Known) => void
  ) {
    const current = state.value;
    // GitHub CLI can keep a retry waiting for a keychain. The user needn't.
    const free = kind === "disconnecting" && current.kind === "retrying";

    if (current.kind !== "ready" && !free) {
      return;
    }

    const { status } = current;
    state.value = { kind, status };
    announce(progress[kind]);
    const settled = await settle(
      operation().then(
        (next) => ({ kind: "ready", status: next }),
        (error) => ({ kind: "ready", status, problem: messageOf(error) })
      )
    );

    if (!settled) {
      return;
    }

    announce();

    if (settled.kind === "ready" && !settled.problem) {
      finished(settled.status);
    }
  }

  function report(status: Known) {
    const setup = describeSetup(status);

    if (setup) {
      announce(`${setup.title}.`);
    }

    if (status.kind === "connected") {
      notify({
        id: connectedToast,
        kind: "success",
        message: `Connected to GitHub CLI as @${status.login}.`,
      });
    } else if (status.kind === "needs-attention") {
      announce(`@${status.login} still needs attention.`);
    }
  }

  async function copyLoginCommand() {
    const copied = await bridge.copyGitHubLoginCommand().then(
      () => true,
      () => false
    );
    notify({
      id: "github-command",
      kind: copied ? "success" : "error",
      message: copied
        ? "Command copied."
        : "Loadout couldn't copy the command. Select it to copy it yourself.",
    });
  }

  const stopListening = bridge.onGitHubStatusChange((status) => {
    // Whatever the user is waiting for answers with something newer.
    if (state.value.kind in progress) {
      return;
    }

    void settle(Promise.resolve({ kind: "ready", status }));
  });
  onMounted(() => {
    window.addEventListener("focus", retryLoad);
    void read();
  });
  onBeforeUnmount(() => {
    window.removeEventListener("focus", retryLoad);
    stopListening();
    revision++;
  });

  return {
    state,
    login: computed(() => loginOf(state.value)),
    needsAttention: computed(
      () =>
        "status" in state.value && state.value.status.kind === "needs-attention"
    ),
    openSettings,
    retryLoad,
    copyLoginCommand,
    connect: () => change("connecting", bridge.connectGitHub, report),
    retry: () => change("retrying", bridge.retryGitHub, report),
    disconnect: () =>
      change("disconnecting", bridge.disconnectGitHub, () =>
        announce("Disconnected from GitHub CLI.")
      ),
  };
}

export type GitHubConnectionStore = ReturnType<typeof createGitHubConnection>;
const connectionKey: InjectionKey<GitHubConnectionStore> =
  Symbol("github-connection");

export function provideGitHubConnection(shell: Shell): GitHubConnectionStore {
  const connection = createGitHubConnection(shell);
  provide(connectionKey, connection);

  return connection;
}

export function useGitHubConnection(): GitHubConnectionStore {
  const connection = inject(connectionKey);

  if (!connection) {
    throw new Error("The GitHub CLI connection has not been provided.");
  }

  return connection;
}
