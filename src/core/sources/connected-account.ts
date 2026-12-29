import { oldestGitHubCliVersion } from "../../shared/github-cli";
import type { GitHubConnectionProblem, GitHubStatus } from "../api";
import type { SavedGitHubLogin } from "../library/github-connection-file";
import { createSerialQueue } from "../serial-queue";
import type { GitHubCli, GitHubCliAnswer } from "./github-cli";

export interface KnownToken {
  kind: "known";
  value: string;
}

// Only ever in memory.
type Token =
  | { kind: "unknown" }
  // Shared by every request that needs it.
  | { kind: "looking"; lookup: Promise<KnownToken> }
  | KnownToken;

/** The GitHub CLI account the user connected, until they disconnect. */
export interface Pin {
  login: string;
  /**
   * Stays the same while GitHub CLI replaces the token. Each connection has a
   * new one, even to the same account.
   */
  sessionKey: object;
  token: Token;
  /**
   * Why Loadout can't use the account, and what the user can do about it. Stays
   * until GitHub accepts a token.
   */
  problem?: GitHubConnectionProblem;
}

/**
 * Loadout can't use the connected account. Nothing carries on without the
 * account, or a private Source would look like it is gone.
 */
export class GitHubConnectionError extends Error {
  constructor({ message }: GitHubConnectionProblem) {
    super(`${message} Then try again in Settings.`);
  }
}

function describeProblem(
  login: string,
  answer: Exclude<GitHubCliAnswer, { kind: "token" }>
): GitHubConnectionProblem {
  switch (answer.kind) {
    case "missing":
      return {
        message: `Loadout can't find GitHub CLI. Install version ${oldestGitHubCliVersion} or later.`,
        signIn: false,
      };
    case "outdated":
      return {
        message: `GitHub CLI ${answer.version} is too old. Update it to ${oldestGitHubCliVersion} or later.`,
        signIn: false,
      };
    case "signed-out":
    case "account-missing":
      return {
        message: `GitHub CLI can't sign in as @${login}. Unlock your keychain, or sign in again from a terminal.`,
        signIn: true,
      };
    case "failed":
      return {
        message: `GitHub CLI couldn't get a token for @${login}. Check that it works in a terminal.`,
        signIn: false,
      };
  }
}

function createPin(login: string, token: Token): Pin {
  return { login, token, sessionKey: {} };
}

/** Remembers which account is connected, its token and what is wrong with it. */
export function createConnectedAccount(
  cli: GitHubCli | undefined,
  saved: SavedGitHubLogin
) {
  let pin: Pin | undefined;
  let loading: Promise<void> | undefined;
  const listeners = new Set<(status: GitHubStatus) => void>();

  // GitHub CLI can replace a token while it answers. Never ask it twice at once.
  const takeTurn = createSerialQueue();

  function askGitHubCli(login?: string): Promise<GitHubCliAnswer> {
    return takeTurn(async () => cli?.readToken(login) ?? { kind: "missing" });
  }

  function load(): Promise<void> {
    loading ??= saved.read().then(
      (login) => {
        if (login) {
          pin = createPin(login, { kind: "unknown" });
        }
      },
      (error: unknown) => {
        loading = undefined;
        throw error;
      }
    );

    return loading;
  }

  async function currentPin(): Promise<Pin | undefined> {
    if (cli) {
      await load();
    }

    return pin;
  }

  function describe(): GitHubStatus {
    if (!cli) {
      return { kind: "unavailable" };
    }

    if (!pin) {
      return { kind: "disconnected" };
    }

    const { login, problem } = pin;

    return problem
      ? { kind: "needs-attention", login, ...problem }
      : { kind: "connected", login };
  }

  async function status(): Promise<GitHubStatus> {
    await currentPin();

    return describe();
  }

  function tellListeners() {
    for (const listener of listeners) {
      listener(describe());
    }
  }

  function setPin(next: Pin | undefined) {
    const changed = pin !== next;
    pin = next;

    if (changed) {
      tellListeners();
    }
  }

  function setProblem(current: Pin, problem?: GitHubConnectionProblem) {
    const changed = current.problem?.message !== problem?.message;
    current.problem = problem;

    if (changed && current === pin) {
      tellListeners();
    }
  }

  async function lookUpToken(current: Pin): Promise<KnownToken> {
    const answer = await askGitHubCli(current.login);

    if (answer.kind === "token") {
      const token: KnownToken = { kind: "known", value: answer.token };
      current.token = token;

      return token;
    }

    const problem = describeProblem(current.login, answer);
    current.token = { kind: "unknown" };
    setProblem(current, problem);
    throw new GitHubConnectionError(problem);
  }

  async function findToken(current: Pin): Promise<KnownToken> {
    if (current.token.kind === "known") {
      return current.token;
    }

    if (current.token.kind === "unknown") {
      current.token = { kind: "looking", lookup: lookUpToken(current) };
    }

    return current.token.lookup;
  }

  // Leaves a look for another one alone.
  function forgetToken(current: Pin) {
    if (current.token.kind === "known") {
      current.token = { kind: "unknown" };
    }
  }

  return {
    askGitHubCli,
    currentPin,
    /** Whether the user is still connected as they were then. */
    isPinned: (current: Pin) => current === pin,
    describe,
    status,
    setProblem,
    findToken,
    forgetToken,

    refuse(current: Pin): GitHubConnectionError {
      const problem = {
        message: `GitHub no longer accepts GitHub CLI's sign-in for @${current.login}. Sign in again from a terminal.`,
        signIn: true,
      };
      forgetToken(current);
      setProblem(current, problem);

      return new GitHubConnectionError(problem);
    },

    connect(login: string, token: string) {
      setPin(createPin(login, { kind: "known", value: token }));
    },

    async disconnect() {
      if (!cli) {
        return;
      }

      // An unreadable connection can still be forgotten.
      await load().catch(() => {});
      await saved.forget();
      setPin(undefined);
      loading = Promise.resolve();
    },

    onStatusChange(listener: (status: GitHubStatus) => void) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type ConnectedAccount = ReturnType<typeof createConnectedAccount>;
