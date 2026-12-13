import type { GitHubAccount, GitHubStatus } from "../api";
import { createSerialQueue } from "../serial-queue";
import {
  createDeviceFlow,
  parseCredential,
  type Credential,
  type DeviceGrant,
  type GitHubFetch,
} from "./github-device-flow";

export interface SecretStore {
  isAvailable(): Promise<boolean>;
  read(): Promise<string | undefined>;
  write(secret: string): Promise<void>;
  remove(): Promise<void>;
}

export interface GitHubSignInOptions {
  clientId: string;
  secretStore: SecretStore;
}

const unavailable = {
  kind: "unavailable",
  message:
    "GitHub sign-in isn't configured in this build. You can still use public repositories.",
} as const;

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
  let credential: Credential | undefined;
  let reauthorize = false;
  let grant: DeviceGrant | undefined;
  let attempt: AbortController | undefined;
  const saveSerially = createSerialQueue();
  let storageError: string | undefined;
  const loaded = (async () => {
    try {
      const stored = await options?.secretStore.read();
      if (stored) credential = parseCredential(stored);
    } catch {
      storageError =
        "Couldn't read your saved GitHub sign-in. Unlock your system keychain and restart loadout, or sign out to clear it.";
    }
  })();

  async function clearStoredAccount() {
    try {
      await options?.secretStore.remove();
      storageError = undefined;
    } catch {
      storageError =
        "Couldn't remove your saved GitHub sign-in. Try signing out again before closing loadout.";
    }
  }

  function cancel() {
    attempt?.abort();
    grant = undefined;
    attempt = undefined;
  }

  async function invalidate(rejected: Credential) {
    // A late 401 from a previous account must not sign out a new one.
    if (credential !== rejected) return;
    credential = undefined;
    reauthorize = true;
    await saveSerially(clearStoredAccount);
  }

  function expired() {
    return (
      credential?.expiresAt !== undefined && Date.now() >= credential.expiresAt
    );
  }

  async function status(): Promise<GitHubStatus> {
    await loaded;
    if (!options) return unavailable;
    if (grant && Date.now() >= grant.expiresAt) {
      cancel();
      return { kind: "expired" };
    }
    if (grant)
      return {
        kind: "pending",
        userCode: grant.userCode,
        retryAfterMs: Math.max(
          0,
          Math.min(grant.expiresAt, grant.nextPoll) - Date.now()
        ),
      };
    if (credential && expired()) await invalidate(credential);
    if (storageError) return { kind: "storage-error", message: storageError };
    if (reauthorize) return { kind: "reauthorize" };
    return credential
      ? { kind: "signed-in", login: credential.login }
      : { kind: "signed-out" };
  }

  const account: GitHubAccount = {
    getGitHubStatus: status,

    async startGitHubSignIn() {
      cancel();
      attempt = new AbortController();
      const { signal } = attempt;
      await loaded;
      if (!flow || !options || signal.aborted || credential || storageError)
        return status();
      if (!(await options.secretStore.isAvailable().catch(() => false))) {
        return {
          kind: "unavailable",
          message:
            "Secure storage is unavailable. Unlock your system keychain and try again. Public repositories still work.",
        };
      }
      if (signal.aborted) return status();
      try {
        const code = await flow.start(signal);
        if (!signal.aborted) grant = code;
        return status();
      } catch {
        if (signal.aborted) return status();
        cancel();
        throw new Error("GitHub couldn't start sign-in. Try again.");
      }
    },

    async pollGitHubSignIn() {
      if (
        !grant ||
        !attempt ||
        !flow ||
        !options ||
        Date.now() < grant.nextPoll ||
        Date.now() >= grant.expiresAt
      )
        return status();
      const { signal } = attempt;
      // Don't let a second call trigger an overlapping token exchange.
      grant.nextPoll = grant.expiresAt;
      let result: Awaited<ReturnType<typeof flow.poll>>;
      try {
        result = await flow.poll(grant, signal);
      } catch {
        if (signal.aborted) return status();
        cancel();
        throw new Error("GitHub couldn't finish sign-in. Try again.");
      }
      if (signal.aborted || result === "pending") return status();
      if (typeof result === "string") {
        cancel();
        return { kind: result };
      }
      await saveSerially(async () => {
        if (signal.aborted) return;
        try {
          await options.secretStore.write(JSON.stringify(result));
          if (signal.aborted) {
            await clearStoredAccount();
            return;
          }
          credential = result;
          reauthorize = false;
        } catch {
          throw new Error("Couldn't save your GitHub sign-in securely.");
        } finally {
          if (!signal.aborted) cancel();
        }
      });
      return status();
    },

    async cancelGitHubSignIn() {
      cancel();
      await saveSerially(async () => {});
    },

    async signOutOfGitHub() {
      cancel();
      await loaded;
      credential = undefined;
      reauthorize = false;
      await saveSerially(clearStoredAccount);
      if (storageError) throw new Error(storageError);
    },
  };
  return {
    account,
    invalidate,
    async currentCredential() {
      await loaded;
      if (credential && expired()) {
        await invalidate(credential);
        throw new GitHubAuthorizationError();
      }
      return credential;
    },
  };
}
