import { messageOf } from "../../shared/error-message";
import {
  gitHubLoginCommand,
  oldestGitHubCliVersion,
} from "../../shared/github-cli";
import type {
  GitHubConnection,
  GitHubConnectionProblem,
  GitHubStatus,
} from "../api";
import {
  isLogin,
  type SavedGitHubLogin,
} from "../library/github-connection-file";
import { createSerialQueue } from "../serial-queue";
import type { GitHubCli, GitHubCliAnswer } from "./github-cli";
import {
  apiHeaders,
  defaultApiBaseUrl,
  readJson,
  send,
  type GitHubFetch,
} from "./github-request";

interface KnownToken {
  kind: "known";
  value: string;
}

export interface ActiveCredential {
  login: string;
  // GitHub CLI can give out the same value again. It is another token then.
  token: KnownToken;
  // The same while GitHub CLI replaces the token, and new for each connection,
  // even to the same account.
  sessionKey: object;
}

// Only ever in memory.
type Token =
  | { kind: "unknown" }
  // Shared by every request that needs it.
  | { kind: "looking"; lookup: Promise<KnownToken> }
  | KnownToken;

// The GitHub CLI account the user connected, until they disconnect.
interface Pin {
  login: string;
  sessionKey: object;
  token: Token;
  // Why Loadout can't use the account, and what the user can do about it. It
  // stays until GitHub accepts a token.
  problem?: GitHubConnectionProblem;
}

// Loadout can't use the connected account. Nothing carries on without it, or a
// private Source would look like it is gone.
export class GitHubConnectionError extends Error {
  constructor({ message }: GitHubConnectionProblem) {
    super(`${message} Then try again in Settings.`);
  }
}

export class GitHubConnectionChanged extends Error {
  constructor() {
    super("Your GitHub CLI connection changed. Try again.");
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

function noToken() {
  return new Error(
    "GitHub CLI couldn't get a token. Check that it works in a terminal, then try again."
  );
}

function createPin(login: string, token: Token): Pin {
  return { login, token, sessionKey: {} };
}

export function createGitHubSession(
  cli: GitHubCli | undefined,
  saved: SavedGitHubLogin,
  request: GitHubFetch
) {
  let pin: Pin | undefined;
  let loading: Promise<void> | undefined;
  // Replaced each time the user connects or disconnects.
  let choice = {};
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

  function refuse(current: Pin): GitHubConnectionError {
    const problem = {
      message: `GitHub no longer accepts GitHub CLI's sign-in for @${current.login}. Sign in again from a terminal.`,
      signIn: true,
    };
    forgetToken(current);
    setProblem(current, problem);

    return new GitHubConnectionError(problem);
  }

  // Undefined if GitHub doesn't accept the token.
  async function readLogin(token: string): Promise<string | undefined> {
    const response = await send(request, `${defaultApiBaseUrl}/user`, {
      ...apiHeaders,
      Authorization: `Bearer ${token}`,
    });

    if (response.status === 401) {
      return undefined;
    }

    const user = response.ok
      ? await readJson<{ login?: unknown } | null>(response).catch(() => null)
      : null;

    if (!isLogin(user?.login)) {
      throw new Error("GitHub couldn't confirm your account. Try again later.");
    }

    return user.login;
  }

  // Leaves behind whatever is still wrong with the account.
  async function tryAgain(current: Pin): Promise<void> {
    forgetToken(current);
    // Without a token, why not is the account's problem already.
    const token = await findToken(current).catch(() => undefined);

    if (!token || current !== pin) {
      return;
    }

    const answer = await readLogin(token.value).then(
      (login) => (login ? "accepted" : "refused"),
      (error: unknown) => ({ message: messageOf(error), signIn: false })
    );

    // A request may have found out more since, with a newer token.
    if (current.token !== token) {
      return;
    }

    if (answer === "refused") {
      refuse(current);
    } else {
      setProblem(current, answer === "accepted" ? undefined : answer);
    }
  }

  const connection: GitHubConnection = {
    getGitHubStatus: status,

    async connectGitHub() {
      const attempt = (choice = {});
      const before = await status();

      if (before.kind !== "disconnected") {
        return before;
      }

      const active = await askGitHubCli();

      if (active.kind === "failed" || active.kind === "account-missing") {
        throw noToken();
      }

      if (active.kind !== "token") {
        return active;
      }

      if (choice !== attempt) {
        return status();
      }

      const login = await readLogin(active.token);

      if (!login) {
        return { kind: "signed-out" };
      }

      if (choice !== attempt) {
        return status();
      }

      // Loadout asks for the account by name from now on, and GitHub CLI only
      // learns a new name when the user signs in.
      const named = await askGitHubCli(login);

      if (named.kind === "account-missing") {
        throw new Error(
          `GitHub CLI doesn't know your account as @${login}. Run ${gitHubLoginCommand} in a terminal, then try again.`
        );
      }

      if (named.kind !== "token") {
        throw noToken();
      }

      if (choice === attempt) {
        await saved.save(login);
      }

      if (choice === attempt) {
        setPin(createPin(login, { kind: "known", value: named.token }));
      }

      return status();
    },

    async retryGitHub() {
      const current = await currentPin();

      if (current) {
        await tryAgain(current);
      }

      return status();
    },

    async disconnectGitHub() {
      choice = {};

      if (cli) {
        // An unreadable connection can still be forgotten.
        await load().catch(() => {});
        await saved.forget();
        setPin(undefined);
        loading = Promise.resolve();
      }

      return status();
    },

    onGitHubStatusChange(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };

  // The requests of one operation all go out with the access it started with.
  // Looking for a private Source without the account finds that it is gone.
  function openAccess() {
    let started: Promise<Pin | undefined> | undefined;

    function start() {
      started ??= currentPin();

      return started;
    }

    return {
      async login(): Promise<string | undefined> {
        return (await start())?.login;
      },

      // Undefined without a connection. A rejected credential gets another
      // token.
      async credential(
        rejected?: ActiveCredential
      ): Promise<ActiveCredential | undefined> {
        const current = await start();

        if (!current) {
          return undefined;
        }

        if (current !== pin) {
          throw new GitHubConnectionChanged();
        }

        // Another request may have replaced it already.
        if (rejected && current.token === rejected.token) {
          forgetToken(current);
        }

        const token = await findToken(current);

        if (current !== pin) {
          throw new GitHubConnectionChanged();
        }

        const { login, sessionKey } = current;

        return { login, token, sessionKey };
      },

      // GitHub answered as the account, so whatever was wrong with it is over.
      async accepted({ token }: ActiveCredential): Promise<void> {
        const current = await start();

        if (current?.token === token) {
          setProblem(current);
        }
      },

      // GitHub refused a token that GitHub CLI had only just given out.
      async refused({ token }: ActiveCredential): Promise<Error> {
        const current = await start();

        if (!current || current !== pin) {
          return new GitHubConnectionChanged();
        }

        // GitHub CLI has given out a different one since, which may well work.
        if (
          current.token.kind === "known" &&
          current.token.value !== token.value
        ) {
          return new GitHubConnectionChanged();
        }

        return refuse(current);
      },
    };
  }

  return {
    connection,
    openAccess,
    canConnect: () => describe().kind === "disconnected",
  };
}

export type GitHubSession = ReturnType<typeof createGitHubSession>;
export type GitHubAccess = ReturnType<GitHubSession["openAccess"]>;
