import {
  GitHubRateLimitError,
  type GitHubRequestAllowance,
} from "../library/github-allowance-file";
import { readGitHubObservation } from "./github-rate-limit";
import {
  apiHeaders,
  send,
  userAgentHeaders,
  type GitHubFetch,
} from "./github-request";
import type { ActiveCredential, GitHubSession } from "./github-session";
import { explainSso, needsSso } from "./github-sso";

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

// Sends requests as the connected account, within what GitHub allows it.
export function createGitHubClient({
  apiBaseUrl,
  request,
  session,
  allowance,
  mode,
}: GitHubClientOptions) {
  // Connecting only helps if the limit was for anonymous requests.
  async function connectHint(credential: ActiveCredential | undefined) {
    return !credential && (await session.canConnect())
      ? " Connect GitHub CLI in Settings for a higher limit."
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
      if (credential && response.status === 401) {
        // GitHub CLI may have replaced the token since. Retry once.
        credential = await session.currentCredential(credential);
        response = await sendApiRequest(credential);
      }
      if (credential) {
        if (response.status === 401) throw session.refused(credential);
        session.accepted(credential);
      }
      const observation = await readGitHubObservation(
        response,
        raw ? "raw" : "rest"
      );
      const retryAt = await allowance.observe(observation, credential?.login);
      if (retryAt !== undefined)
        throw new GitHubRateLimitError(retryAt, await connectHint(credential));
      if (needsSso(response)) throw explainSso(path, response);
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
