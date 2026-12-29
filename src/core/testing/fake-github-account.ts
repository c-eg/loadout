import type { GitHubCli, GitHubCliAnswer } from "../sources/github-cli";
import type { GitHubFetch } from "../sources/github-request";
import type { FakeGitHub } from "./fake-github";

export async function withAllowance(
  response: Response,
  remaining: number,
  reset = 900,
  limit = 60
): Promise<Response> {
  const headers = new Headers(response.headers);
  headers.set("X-RateLimit-Limit", String(limit));
  headers.set("X-RateLimit-Remaining", String(remaining));
  headers.set("X-RateLimit-Reset", String(reset));
  const body = response.body ? await response.arrayBuffer() : null;

  return new Response(body, { status: response.status, headers });
}

// GitHub CLI on this computer, signed in as @octocat.
function createFakeGitHubCli() {
  const cli = {
    // Which account each call was for. The active one has no name.
    calls: [] as Array<string | undefined>,
    active: "octocat",
    tokens: new Map([["octocat", "gho_fixture"]]),
    // What it answers in place of a token.
    problem: undefined as GitHubCliAnswer | undefined,
    async readToken(login?: string): Promise<GitHubCliAnswer> {
      cli.calls.push(login);

      if (cli.problem) {
        return cli.problem;
      }

      const token = cli.tokens.get(login ?? cli.active);

      if (token) {
        return { kind: "token", token };
      }

      return { kind: login ? "account-missing" : "signed-out" };
    },
  } satisfies GitHubCli & Record<string, unknown>;

  return cli;
}

// Everything outside Loadout that a GitHub CLI connection needs.
export function createFakeGitHubAccount({
  apiBaseUrl,
  rawBaseUrl,
}: FakeGitHub) {
  async function request(...[url, init]: Parameters<GitHubFetch>) {
    const authorized = new Headers(init.headers).has("authorization");

    if (authorized && init.redirect !== "error") {
      throw new Error("Unexpected redirect policy");
    }

    const { origin, pathname, search } = new URL(url);

    if (origin === "https://api.github.com") {
      return fetch(apiBaseUrl + pathname + search, init);
    }

    if (origin === "https://raw.githubusercontent.com" && !authorized) {
      return fetch(rawBaseUrl + pathname, init);
    }

    throw new Error("Unexpected request");
  }

  return { cli: createFakeGitHubCli(), request };
}
