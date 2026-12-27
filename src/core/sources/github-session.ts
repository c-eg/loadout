import { messageOf } from "../../shared/error-message";
import {
  gitHubLoginCommand,
  oldestGitHubCliVersion,
} from "../../shared/github-cli";
import type { GitHubConnection, GitHubStatus } from "../api";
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

export interface ActiveCredential {
  login: string;
  accessToken: string;
  // The same while GitHub CLI replaces the token, and new for each connection,
  // even to the same account.
  sessionKey: object;
}

interface Connection {
  login: string;
  sessionKey: object;
  // Only ever in memory.
  token?: string;
  // One look for a token, shared by every request that needs it.
  lookup?: Promise<string>;
  // Why Loadout can't use the account, and what the user can do about it.
  problem?: string;
}

// Loadout can't use the connected account. Nothing carries on without it, or a
// private Source would look like it is gone.
export class GitHubConnectionError extends Error {}

function needsAttention(problem: string) {
  return new GitHubConnectionError(`${problem} Then retry in Settings.`);
}

function connectionChanged() {
  return new GitHubConnectionError(
    "Your GitHub CLI connection changed. Try again."
  );
}

function explain(
  login: string,
  answer: Exclude<GitHubCliAnswer, { kind: "token" }>
): string {
  switch (answer.kind) {
    case "missing":
      return `Loadout can't find GitHub CLI. Install version ${oldestGitHubCliVersion} or later.`;
    case "outdated":
      return `GitHub CLI ${answer.version} is too old. Update it to ${oldestGitHubCliVersion} or later.`;
    case "signed-out":
    case "account-missing":
      return `GitHub CLI can't sign in as @${login}. Unlock your keychain, or run ${gitHubLoginCommand} in a terminal.`;
    case "failed":
      return `GitHub CLI couldn't get a token for @${login}. Check that it works in a terminal.`;
  }
}

function pin(login: string, token?: string): Connection {
  return { login, token, sessionKey: {} };
}

export function createGitHubSession(
  // Without it, Loadout is always anonymous.
  cli: GitHubCli | undefined,
  saved: SavedGitHubLogin,
  request: GitHubFetch
) {
  let connection: Connection | undefined;
  let loading: Promise<void> | undefined;
  // Replaced each time the user connects or disconnects.
  let choice = {};
  // GitHub CLI can replace a token while it answers. Never ask it twice at once.
  const takeTurn = createSerialQueue();

  function load(): Promise<void> {
    loading ??= saved.read().then(
      (login) => {
        if (login) connection = pin(login);
      },
      (error: unknown) => {
        loading = undefined;
        throw error;
      }
    );
    return loading;
  }

  async function currentConnection(): Promise<Connection | undefined> {
    if (cli) await load();
    return connection;
  }

  async function status(): Promise<GitHubStatus> {
    const current = await currentConnection();
    if (!cli) return { kind: "unavailable" };
    if (!current) return { kind: "disconnected" };
    const { login, problem } = current;
    return problem
      ? { kind: "needs-attention", login, message: problem }
      : { kind: "connected", login };
  }

  async function askForToken(current: Connection): Promise<string> {
    const { login } = current;
    const answer = await takeTurn(() => cli!.readToken(login));
    if (answer.kind !== "token") {
      current.problem = explain(login, answer);
      throw needsAttention(current.problem);
    }
    current.token = answer.token;
    return answer.token;
  }

  function findToken(current: Connection): Promise<string> {
    current.lookup ??= askForToken(current).finally(() => {
      current.lookup = undefined;
    });
    return current.lookup;
  }

  function refuse(current: Connection): string {
    current.token = undefined;
    current.problem = `GitHub no longer accepts GitHub CLI's sign-in for @${current.login}. Run ${gitHubLoginCommand} in a terminal.`;
    return current.problem;
  }

  // Undefined if GitHub doesn't accept the token.
  async function readLogin(token: string): Promise<string | undefined> {
    const response = await send(request, `${defaultApiBaseUrl}/user`, {
      ...apiHeaders,
      Authorization: `Bearer ${token}`,
    });
    if (response.status === 401) return undefined;
    const user = response.ok
      ? await readJson<{ login?: unknown } | null>(response).catch(() => null)
      : null;
    if (!isLogin(user?.login))
      throw new Error("GitHub couldn't confirm your account. Try again later.");
    return user.login;
  }

  // Why the account still can't be used, or undefined if it can.
  async function findProblem(current: Connection): Promise<string | undefined> {
    try {
      const login = await readLogin(await findToken(current));
      if (!login) return refuse(current);
      return login.toLowerCase() === current.login.toLowerCase()
        ? undefined
        : `@${current.login} is now @${login} on GitHub. Run ${gitHubLoginCommand} in a terminal, disconnect, then connect again.`;
    } catch (error) {
      return error instanceof GitHubConnectionError
        ? current.problem
        : messageOf(error);
    }
  }

  const account: GitHubConnection = {
    getGitHubStatus: status,

    async connectGitHub() {
      const attempt = (choice = {});
      const before = await status();
      if (before.kind !== "disconnected") return before;
      const answer = await takeTurn(() => cli!.readToken());
      if (answer.kind === "failed" || answer.kind === "account-missing")
        throw new Error(
          "GitHub CLI couldn't get a token. Check that it works in a terminal, then try again."
        );
      if (answer.kind !== "token") return answer;
      const login = await readLogin(answer.token);
      if (!login) return { kind: "signed-out" };
      if (choice === attempt) await saved.save(login);
      if (choice === attempt) connection = pin(login, answer.token);
      return status();
    },

    async retryGitHub() {
      const current = await currentConnection();
      if (current) {
        current.token = undefined;
        current.problem = await findProblem(current);
      }
      return status();
    },

    async disconnectGitHub() {
      choice = {};
      if (cli) {
        // An unreadable connection can still be forgotten.
        await load().catch(() => {});
        await saved.forget();
        connection = undefined;
        loading = Promise.resolve();
      }
      return status();
    },
  };

  return {
    account,

    // Whether the user could still connect an account.
    async canConnect() {
      return (await status()).kind === "disconnected";
    },

    // Undefined without a connection. A rejected credential is replaced, unless
    // the user has changed the connection since.
    async currentCredential(
      rejected?: ActiveCredential
    ): Promise<ActiveCredential | undefined> {
      const current = await currentConnection();
      if (rejected && rejected.sessionKey !== current?.sessionKey)
        throw connectionChanged();
      if (!current) return undefined;
      // Another request may have replaced it already.
      if (rejected && rejected.accessToken === current.token)
        current.token = undefined;
      const accessToken = current.token ?? (await findToken(current));
      if (connection !== current) throw connectionChanged();
      const { login, sessionKey } = current;
      return { login, accessToken, sessionKey };
    },

    // GitHub took the credential, so whatever was wrong with it is over.
    accepted({ accessToken }: ActiveCredential) {
      if (connection?.token === accessToken) connection.problem = undefined;
    },

    // GitHub refused a token that GitHub CLI had only just given out.
    refused({ accessToken, sessionKey }: ActiveCredential) {
      const current = connection;
      if (current?.sessionKey !== sessionKey) return connectionChanged();
      if (current.token === accessToken) return needsAttention(refuse(current));
      return current.problem
        ? needsAttention(current.problem)
        : connectionChanged();
    },
  };
}

export type GitHubSession = ReturnType<typeof createGitHubSession>;
