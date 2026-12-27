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
import { isSetup, setupTitle } from "./setup-guidance";

type Known = GitHubStatus | GitHubCliSetup;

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
  const { notify } = useToasts();
  const announce = useAnnouncement();
  const state = shallowRef<ConnectionState>({ kind: "loading" });

  let revision = 0;
  // Undefined if the user has done something else by the time it answers.
  async function settle(answer: Promise<ConnectionState>) {
    const current = ++revision;
    const next = await answer;
    if (current !== revision) return undefined;
    const previous = loginOf(state.value);
    state.value = next;
    if (loginOf(next) !== previous) accountChanged();
    return next;
  }

  function read(problem?: string) {
    return settle(
      bridge.getGitHubStatus().then(
        (status) => ({ kind: "ready", status, problem }),
        (error) => ({ kind: "load-failed", problem: messageOf(error) })
      )
    );
  }

  // A request may have found out since that Loadout can't use the account, or
  // that it can again. This never asks GitHub CLI.
  function refresh() {
    const current = state.value;
    if (current.kind === "load-failed") void read();
    // What to set up stays on screen while the user does it.
    else if (current.kind === "ready" && loginOf(current))
      void read(current.problem);
  }

  async function change(
    kind: Change,
    operation: () => Promise<Known>,
    finished: (status: Known) => void
  ) {
    const current = state.value;
    // GitHub CLI can keep a retry waiting for a keychain. The user needn't.
    const free = kind === "disconnecting" && current.kind === "retrying";
    if (current.kind !== "ready" && !free) return;
    const { status } = current;
    state.value = { kind, status };
    announce(progress[kind]);
    const settled = await settle(
      operation().then(
        (next) => ({ kind: "ready", status: next }),
        (error) => ({ kind: "ready", status, problem: messageOf(error) })
      )
    );
    if (!settled) return;
    announce();
    if (settled.kind === "ready" && !settled.problem) finished(settled.status);
  }

  function report(status: Known) {
    if (status.kind === "connected")
      notify({
        id: "github-connection",
        kind: "success",
        message: `Connected to GitHub CLI as @${status.login}.`,
      });
    else if (status.kind === "needs-attention")
      announce(`@${status.login} still needs attention.`);
    else if (isSetup(status)) announce(`${setupTitle(status)}.`);
  }

  onMounted(() => {
    window.addEventListener("focus", refresh);
    void read();
  });
  onBeforeUnmount(() => {
    window.removeEventListener("focus", refresh);
    revision++;
  });

  return {
    state,
    login: computed(() => loginOf(state.value)),
    openSettings,
    refresh,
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
  if (!connection)
    throw new Error("The GitHub CLI connection has not been provided.");
  return connection;
}
