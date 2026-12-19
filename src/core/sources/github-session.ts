import type { GitHubAccount, GitHubStatus } from "../api";
import { createSerialQueue } from "../serial-queue";
import {
  gitHubCredentials,
  type Credential,
  type SecretStore,
} from "./github-credentials";
import {
  createDeviceFlow,
  type DeviceGrant,
  type GitHubFetch,
} from "./github-device-flow";

export interface GitHubSignInOptions {
  clientId: string;
  secretStore: SecretStore;
}

type StoredAccount =
  | Extract<
      GitHubStatus,
      { kind: "signed-out" | "storage-error" | "reauthorize" }
    >
  | { kind: "signed-in"; credential: Credential };

type SignInAttempt =
  | { kind: "starting"; controller: AbortController }
  | { kind: "waiting"; controller: AbortController; grant: DeviceGrant }
  | {
      kind: "polling";
      controller: AbortController;
      grant: DeviceGrant;
      result: Promise<GitHubStatus>;
    };

export class GitHubAuthorizationError extends Error {
  constructor() {
    super(
      "Your GitHub authorization has expired or been revoked. Sign in again in Settings."
    );
  }
}

export function createGitHubSession(
  options?: GitHubSignInOptions,
  request: GitHubFetch = (url, init) => fetch(url, init)
) {
  const flow = options && createDeviceFlow(options.clientId, request);
  const credentials = options && gitHubCredentials(options.secretStore);
  const saveSerially = createSerialQueue();
  let stored: StoredAccount = { kind: "signed-out" };
  let attempt: SignInAttempt | undefined;
  const loaded = (async () => {
    try {
      const credential = await credentials?.read();
      if (credential) stored = { kind: "signed-in", credential };
    } catch {
      stored = {
        kind: "storage-error",
        message:
          "Couldn't read your saved GitHub sign-in. Unlock your system keychain and restart Loadout, or sign out to clear it.",
      };
    }
  })();

  async function clearStoredAccount() {
    try {
      await credentials?.remove();
    } catch {
      stored = {
        kind: "storage-error",
        message:
          "Couldn't remove your saved GitHub sign-in. Try signing out again before closing Loadout.",
      };
    }
  }

  function cancel() {
    attempt?.controller.abort();
    attempt = undefined;
  }

  async function invalidate(rejected: Credential) {
    // A late 401 from a previous account must not sign out a new one.
    if (stored.kind !== "signed-in" || stored.credential !== rejected) return;
    stored = { kind: "reauthorize" };
    await saveSerially(clearStoredAccount);
  }

  async function expireIfNeeded() {
    await loaded;
    if (stored.kind !== "signed-in") return false;
    const { credential } = stored;
    if (credential.expiresAt === undefined || Date.now() < credential.expiresAt)
      return false;
    await invalidate(credential);
    return true;
  }

  async function status(): Promise<GitHubStatus> {
    if (!options)
      return {
        kind: "unavailable",
        message:
          "GitHub sign-in isn't configured in this build. You can still use public repositories.",
      };
    await expireIfNeeded();
    if (attempt && attempt.kind !== "starting") {
      const { grant } = attempt;
      if (Date.now() >= grant.expiresAt) {
        cancel();
        return { kind: "expired" };
      }
      return {
        kind: "pending",
        userCode: grant.userCode,
        retryAfterMs: Math.max(
          0,
          Math.min(grant.expiresAt, grant.nextPoll) - Date.now()
        ),
      };
    }
    if (stored.kind === "signed-in") {
      const { login, expiresAt } = stored.credential;
      return { kind: "signed-in", login, expiresAt };
    }
    return stored;
  }

  async function poll(
    grant: DeviceGrant,
    controller: AbortController
  ): Promise<GitHubStatus> {
    const { signal } = controller;
    if (!flow || !credentials) return status();
    let result: Awaited<ReturnType<typeof flow.poll>>;
    try {
      result = await flow.poll(grant, signal);
    } catch {
      if (signal.aborted) return status();
      cancel();
      throw new Error("GitHub couldn't finish sign-in. Try again.");
    }
    if (signal.aborted) return status();
    if (result === "pending") {
      attempt = { kind: "waiting", grant, controller };
      return status();
    }
    if (typeof result === "string") {
      cancel();
      return { kind: result };
    }
    await saveSerially(async () => {
      if (signal.aborted) return;
      try {
        await credentials.write(result);
        if (signal.aborted) {
          await clearStoredAccount();
          return;
        }
        stored = { kind: "signed-in", credential: result };
      } catch {
        throw new Error("Couldn't save your GitHub sign-in securely.");
      } finally {
        if (!signal.aborted) cancel();
      }
    });
    return status();
  }

  const account: GitHubAccount = {
    getGitHubStatus: status,

    async startGitHubSignIn() {
      cancel();
      const controller = new AbortController();
      const { signal } = controller;
      attempt = { kind: "starting", controller };
      await expireIfNeeded();
      if (signal.aborted) return status();
      if (
        !flow ||
        !credentials ||
        stored.kind === "signed-in" ||
        stored.kind === "storage-error"
      ) {
        cancel();
        return status();
      }
      const available = await credentials.isAvailable();
      if (signal.aborted) return status();
      if (!available) {
        cancel();
        return {
          kind: "unavailable",
          message:
            "Secure storage is unavailable. Unlock your system keychain and try again. Public repositories still work.",
        };
      }
      try {
        const grant = await flow.start(signal);
        if (!signal.aborted) attempt = { kind: "waiting", controller, grant };
        return status();
      } catch {
        if (signal.aborted) return status();
        cancel();
        throw new Error("GitHub couldn't start sign-in. Try again.");
      }
    },

    pollGitHubSignIn() {
      if (!attempt || attempt.kind === "starting") return status();
      if (attempt.kind === "polling") return attempt.result;
      const { grant, controller } = attempt;
      if (Date.now() < grant.nextPoll || Date.now() >= grant.expiresAt)
        return status();
      const result = poll(grant, controller);
      attempt = { kind: "polling", grant, controller, result };
      return result;
    },

    async cancelGitHubSignIn() {
      cancel();
      // If a write was in progress, wait for its cleanup before confirming cancellation.
      await saveSerially(async () => {});
    },

    async signOutOfGitHub() {
      cancel();
      await loaded;
      stored = { kind: "signed-out" };
      await saveSerially(clearStoredAccount);
      const outcome = await status();
      if (outcome.kind === "storage-error") throw new Error(outcome.message);
    },
  };
  return {
    account,
    invalidate,
    async canStoreSignIn() {
      return credentials ? credentials.isAvailable() : false;
    },
    async currentCredential() {
      if (await expireIfNeeded()) throw new GitHubAuthorizationError();
      return stored.kind === "signed-in" ? stored.credential : undefined;
    },
  };
}
