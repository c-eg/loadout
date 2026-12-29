import {
  GitHubRateLimitError,
  type GitHubRequestAllowance,
} from "./github-allowance";
import { readGitHubObservation } from "./github-rate-limit";
import {
  apiHeaders,
  send,
  userAgentHeaders,
  type GitHubFetch,
} from "./github-request";
import type { ActiveCredential, GitHubAccess } from "./github-session";
import { explainSso, needsSso } from "./github-sso";

interface GetOptions {
  // Where anyone can read the same file without using up the allowance.
  publicFileUrl?: string;
  etag?: string | null;
}

// Any other answer can come from before GitHub looks at the token.
function knowsAccount(response: Response): boolean {
  const { ok, status } = response;

  return ok || status === 304 || status === 404 || needsSso(response);
}

interface GitHubClientOptions {
  apiBaseUrl: string;
  request: GitHubFetch;
  access: GitHubAccess;
  canConnect: () => boolean;
  allowance: GitHubRequestAllowance;
  mode: "check" | "manual";
}

export function createGitHubClient({
  apiBaseUrl,
  request,
  access,
  canConnect,
  allowance,
  mode,
}: GitHubClientOptions) {
  // Connecting only helps if the limit was for anonymous requests.
  function connectHint(credential: ActiveCredential | undefined) {
    return !credential && canConnect()
      ? " Connect GitHub CLI in Settings for a higher limit."
      : "";
  }

  async function getWithCredential(
    path: string,
    initialCredential: ActiveCredential | undefined,
    { publicFileUrl, etag }: GetOptions = {}
  ): Promise<Response> {
    let credential = initialCredential;
    const raw = !credential && publicFileUrl;
    const release = raw
      ? undefined
      : allowance.beforeRequest(credential?.login, mode);

    function sendApiRequest(current: ActiveCredential | undefined) {
      return send(request, `${apiBaseUrl}${path}`, {
        ...apiHeaders,
        ...(etag && { "If-None-Match": etag }),
        ...(current && {
          Authorization: `Bearer ${current.token.value}`,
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
        credential = await access.credential(credential);
        response = await sendApiRequest(credential);
      }

      if (credential && response.status === 401) {
        throw await access.refused(credential);
      }

      if (credential && knowsAccount(response)) {
        await access.accepted(credential);
      }

      const observation = await readGitHubObservation(
        response,
        raw ? "raw" : "rest"
      );
      const retryAt = await allowance.observe(observation, credential?.login);

      if (retryAt !== undefined) {
        throw new GitHubRateLimitError(retryAt, connectHint(credential));
      }

      if (needsSso(response)) {
        throw explainSso(path, response);
      }

      return response;
    } finally {
      release?.();
    }
  }

  return {
    getWithCredential,
    async get(path: string, options?: GetOptions): Promise<Response> {
      return getWithCredential(path, await access.credential(), options);
    },
  };
}

export type GitHubClient = ReturnType<typeof createGitHubClient>;
