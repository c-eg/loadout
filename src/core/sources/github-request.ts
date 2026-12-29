import { SourceNetworkError, SourceUnavailableError } from "./source-adapter";

export type GitHubFetch = (url: string, init: RequestInit) => Promise<Response>;

export const defaultApiBaseUrl = "https://api.github.com";
export const defaultRawBaseUrl = "https://raw.githubusercontent.com";

export const userAgentHeaders = { "User-Agent": "loadout" };
export const apiHeaders = {
  ...userAgentHeaders,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
};

export function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function unreachable(cause: unknown): never {
  throw new SourceNetworkError(
    "GitHub couldn't be reached. Check your internet connection and try again.",
    { cause }
  );
}

// GitHub returns a permanent API redirect for renamed public repositories.
function renamedRepositoryUrl(
  url: string,
  response: Response
): string | undefined {
  const { origin, pathname } = new URL(url);

  if (response.status !== 301 || !/^\/repos\/[^/]+\/[^/]+$/.test(pathname)) {
    return undefined;
  }

  const location = response.headers.get("location");
  const next = location && URL.parse(location, url);

  return next &&
    next.origin === defaultApiBaseUrl &&
    origin === defaultApiBaseUrl
    ? next.href
    : undefined;
}

function isUnexpectedRedirect(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.cause instanceof Error &&
    error.cause.message === "unexpected redirect"
  );
}

// Never follows a redirect with a credential, which could end up elsewhere.
export async function send(
  request: GitHubFetch,
  url: string,
  headers: Record<string, string>
): Promise<Response> {
  try {
    const signal = AbortSignal.timeout(60000);
    const anonymous = !headers.Authorization;
    const response = await request(url, {
      headers,
      redirect: anonymous ? "manual" : "error",
      signal,
    });
    const renamed = anonymous && renamedRepositoryUrl(url, response);

    return renamed
      ? await request(renamed, { headers, redirect: "error", signal })
      : response;
  } catch (error) {
    if (isUnexpectedRedirect(error)) {
      throw new SourceUnavailableError(
        "The repository or branch has moved. Check its new address before adding it again.",
        { cause: error }
      );
    }

    return unreachable(error);
  }
}

export async function readJson<T>(response: Response): Promise<T> {
  // The connection can still fail after headers arrive. Keep malformed JSON
  // separate from a transport interruption.
  const body = await response.text().catch(unreachable);

  return JSON.parse(body) as T;
}

export function unexpectedResponseError(
  response: Response,
  unavailableMessage?: string
): Error {
  if ([301, 403, 404, 410].includes(response.status)) {
    return new SourceUnavailableError(
      unavailableMessage ??
        `GitHub couldn't find the requested files (HTTP ${response.status}). Check the repository address and your access.`
    );
  }

  return new Error(
    `GitHub responded with an unexpected error (HTTP ${response.status}). Try again later.`
  );
}
