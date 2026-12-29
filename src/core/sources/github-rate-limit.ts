import { needsSso } from "./github-sso";

function header(value: string | null) {
  if (!value || !/^\d+$/.test(value)) {
    return;
  }

  const n = Number(value);

  if (Number.isSafeInteger(n)) {
    return n;
  }
}

async function limitMessage(response: Response) {
  const body = await response.json().catch(() => undefined);

  return (
    body !== null &&
    typeof body === "object" &&
    "message" in body &&
    typeof body.message === "string" &&
    /\b(secondary rate limit|api rate limit exceeded|abuse detection mechanism)\b/i.test(
      body.message
    )
  );
}

export interface GitHubObservation {
  resource: "rest" | "raw";
  notModified: boolean;
  limit?: number;
  remaining?: number;
  resetAt?: number;
  limited: boolean;
  retryAfterMs?: number;
}

export async function readGitHubObservation(
  response: Response,
  resource: GitHubObservation["resource"]
): Promise<GitHubObservation> {
  const { headers, status } = response;
  const remaining = header(headers.get("x-ratelimit-remaining"));
  const limit = header(headers.get("x-ratelimit-limit"));
  const reset = header(headers.get("x-ratelimit-reset"));
  const delay = header(headers.get("retry-after"));
  const limited =
    status === 429 ||
    (status === 403 &&
      !needsSso(response) &&
      (remaining === 0 ||
        headers.has("retry-after") ||
        (await limitMessage(response))));

  return {
    resource,
    notModified: status === 304,
    remaining,
    limit,
    limited,
    resetAt: reset && reset * 1000,
    retryAfterMs: delay && delay * 1000,
  };
}
