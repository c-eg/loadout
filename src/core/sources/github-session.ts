import { messageOf } from "../../shared/error-message";
import { gitHubLoginCommand } from "../../shared/github-cli";
import type { GitHubConnection } from "../api";
import {
  isLogin,
  type SavedGitHubLogin,
} from "../library/github-connection-file";
import {
  createConnectedAccount,
  type ConnectedAccount,
  type KnownToken,
  type Pin,
} from "./connected-account";
import type { GitHubCli } from "./github-cli";
import {
  apiHeaders,
  defaultApiBaseUrl,
  readJson,
  send,
  type GitHubFetch,
} from "./github-request";

export interface ActiveCredential {
  // GitHub CLI can give out the same value again. It is another token then.
  token: KnownToken;
  login: string;
  sessionKey: Pin["sessionKey"];
}

export class GitHubConnectionChanged extends Error {
  constructor() {
    super("Your GitHub CLI connection changed. Try again.");
  }
}

function noToken() {
  return new Error(
    "GitHub CLI couldn't get a token. Check that it works in a terminal, then try again."
  );
}

// The requests of one operation all go out with the access it started with.
// Looking for a private Source without the account finds that it is gone.
function openAccess(account: ConnectedAccount) {
  let started: Promise<Pin | undefined> | undefined;

  function start() {
    started ??= account.currentPin();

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

      if (!account.isPinned(current)) {
        throw new GitHubConnectionChanged();
      }

      // Another request may have replaced it already.
      if (rejected && current.token === rejected.token) {
        account.forgetToken(current);
      }

      const token = await account.findToken(current);

      if (!account.isPinned(current)) {
        throw new GitHubConnectionChanged();
      }

      const { login, sessionKey } = current;

      return { login, token, sessionKey };
    },

    // GitHub answered as the account, so whatever was wrong with it is over.
    async accepted({ token }: ActiveCredential): Promise<void> {
      const current = await start();

      if (current?.token === token) {
        account.setProblem(current);
      }
    },

    // GitHub refused a token that GitHub CLI had only just given out.
    async refused({ token }: ActiveCredential): Promise<Error> {
      const current = await start();

      if (!current || !account.isPinned(current)) {
        return new GitHubConnectionChanged();
      }

      // GitHub CLI has given out a different one since, which may well work.
      if (
        current.token.kind === "known" &&
        current.token.value !== token.value
      ) {
        return new GitHubConnectionChanged();
      }

      return account.refuse(current);
    },
  };
}

export function createGitHubSession(
  cli: GitHubCli | undefined,
  saved: SavedGitHubLogin,
  request: GitHubFetch
) {
  const account = createConnectedAccount(cli, saved);
  const { askGitHubCli, status } = account;
  // Replaced each time the user connects or disconnects.
  let choice = {};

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
    account.forgetToken(current);
    // Without a token, why not is the account's problem already.
    const token = await account.findToken(current).catch(() => undefined);

    if (!token || !account.isPinned(current)) {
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
      account.refuse(current);
    } else {
      account.setProblem(current, answer === "accepted" ? undefined : answer);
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
        account.connect(login, named.token);
      }

      return status();
    },

    async retryGitHub() {
      const current = await account.currentPin();

      if (current) {
        await tryAgain(current);
      }

      return status();
    },

    async disconnectGitHub() {
      choice = {};
      await account.disconnect();

      return status();
    },

    onGitHubStatusChange: account.onStatusChange,
  };

  return {
    connection,
    openAccess: () => openAccess(account),
    canConnect: () => account.describe().kind === "disconnected",
  };
}

export type GitHubSession = ReturnType<typeof createGitHubSession>;
export type GitHubAccess = ReturnType<typeof openAccess>;
