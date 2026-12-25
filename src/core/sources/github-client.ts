import {
  GitHubRateLimitError,
  type GitHubRequestAllowance,
} from "../library/github-allowance-file";
import type { GitHubFetch } from "./github-device-flow";
import { readGitHubObservation } from "./github-rate-limit";
import { send } from "./github-request";
import {
  GitHubAuthorizationError,
  type ActiveCredential,
  type GitHubSession,
} from "./github-session";

const userAgentHeaders = { "User-Agent": "loadout" };
const apiHeaders = {
  ...userAgentHeaders,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
};

interface GetOptions {
  // Where anyone can read the same file without using up the allowance.
  publicFileUrl?: string;
  etag?: string | null;
}

interface GitHubClientOptions {
  apiBaseUrl: string;
  request: GitHubFetch;
  session: GitHubSession;
  allowance: GitHubRequestAllowance;
  mode: "check" | "manual";
}

// Sends requests as whoever is signed in, within what GitHub allows them.
export function createGitHubClient({
  apiBaseUrl,
  request,
  session,
  allowance,
  mode,
}: GitHubClientOptions) {
  // Signing in only helps if the limit was for anonymous requests.
  async function signInHint(credential: ActiveCredential | undefined) {
    const { kind } = await session.account.getGitHubStatus();
    return !credential &&
      (kind === "signed-out" || kind === "reauthorize") &&
      (await session.canStoreSignIn())
      ? " Sign in with GitHub in Settings for higher rate limits."
      : "";
  }

  async function getWithCredential(
    path: string,
    credential: ActiveCredential | undefined,
    { publicFileUrl, etag }: GetOptions = {}
  ): Promise<Response> {
    const raw = !credential && publicFileUrl;
    const release = raw
      ? undefined
      : allowance.beforeRequest(credential?.login, mode);
    function sendApiRequest(current: ActiveCredential | undefined) {
      return send(request, `${apiBaseUrl}${path}`, {
        ...apiHeaders,
        ...(etag && { "If-None-Match": etag }),
        ...(current && {
          Authorization: `Bearer ${current.accessToken}`,
        }),
        ...(publicFileUrl && { Accept: "application/vnd.github.raw+json" }),
      });
    }
    try {
      let response = raw
        ? await send(request, publicFileUrl, userAgentHeaders)
        : await sendApiRequest(credential);
      if (credential?.refresh && response.status === 401) {
        // GitHub can expire the token before our local deadline. Retry once.
        credential = await session.currentCredential(credential);
        if (!credential) throw new GitHubAuthorizationError();
        response = await sendApiRequest(credential);
      }
      if (credential && response.status === 401) {
        await session.invalidate(credential);
        throw new GitHubAuthorizationError();
      }
      const observation = await readGitHubObservation(
        response,
        raw ? "raw" : "rest"
      );
      const retryAt = await allowance.observe(observation, credential?.login);
      if (retryAt !== undefined)
        throw new GitHubRateLimitError(retryAt, await signInHint(credential));
      return response;
    } finally {
      release?.();
    }
  }

  return {
    getWithCredential,
    async get(path: string, options?: GetOptions): Promise<Response> {
      return getWithCredential(
        path,
        await session.currentCredential(),
        options
      );
    },
  };
}

export type GitHubClient = ReturnType<typeof createGitHubClient>;
