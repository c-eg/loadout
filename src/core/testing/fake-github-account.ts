import type { SecretStore } from "../sources/github-credentials";
import type { GitHubFetch } from "../sources/github-device-flow";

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

export function createFakeGitHubAccount(
  { apiBaseUrl, rawBaseUrl }: FakeGitHub,
  clientId = "test-app",
  isDeviceApproved = () => true
) {
  let secret: string | undefined;
  const secretStore: SecretStore = {
    async isAvailable() {
      return true;
    },
    async read() {
      return secret;
    },
    async write(value) {
      secret = value;
    },
    async remove() {
      secret = undefined;
    },
  };
  const device = { interval: 5, expires_in: 900 };
  const replies: Record<string, unknown>[] = [];
  const accessToken = "ghu_fixture";
  const tokens = {
    access_token: accessToken,
    expires_in: 28800,
    token_type: "bearer",
    scope: "",
    refresh_token: "ghr_fixture",
    refresh_token_expires_in: 15897600,
  };
  const refreshes: string[] = [];
  const deviceCode = "0123456789abcdef0123456789abcdef01234567";
  const request: GitHubFetch = async (url, init) => {
    const headers = new Headers(init.headers);
    if (headers.has("authorization") && init.redirect !== "error")
      throw new Error("Unexpected redirect policy");
    const endpoint = new URL(url);
    if (
      endpoint.origin === "https://api.github.com" &&
      endpoint.pathname.startsWith("/repos/")
    ) {
      return fetch(apiBaseUrl + endpoint.pathname + endpoint.search, init);
    }
    if (
      endpoint.origin === "https://raw.githubusercontent.com" &&
      !headers.has("authorization")
    ) {
      return fetch(rawBaseUrl + endpoint.pathname, init);
    }
    if (init.redirect !== "error")
      throw new Error("Unexpected redirect policy");
    if (
      url === "https://api.github.com/user" &&
      headers.get("Authorization") === `Bearer ${accessToken}`
    ) {
      return Response.json({ login: "octocat" });
    }
    const form = new URLSearchParams(String(init.body));
    if (
      init.method !== "POST" ||
      form.get("client_id") !== clientId ||
      headers.get("Accept") !== "application/json"
    ) {
      throw new Error("Invalid request");
    }
    if (url === "https://github.com/login/device/code" && form.size === 1) {
      return Response.json({
        device_code: deviceCode,
        user_code: "WDJB-MJHT",
        verification_uri: "https://github.com/login/device",
        ...device,
      });
    }
    if (
      url === "https://github.com/login/oauth/access_token" &&
      form.get("device_code") === deviceCode &&
      form.get("grant_type") === "urn:ietf:params:oauth:grant-type:device_code"
    ) {
      if (!isDeviceApproved()) {
        return Response.json({ error: "authorization_pending" });
      }
      return Response.json(replies.shift() ?? tokens);
    }
    if (
      url === "https://github.com/login/oauth/access_token" &&
      form.get("grant_type") === "refresh_token" &&
      form.size === 3 &&
      !headers.has("authorization")
    ) {
      refreshes.push(form.get("refresh_token") ?? "");
      return Response.json(
        replies.shift() ?? {
          ...tokens,
          refresh_token: `ghr_rotated${refreshes.length}`,
        }
      );
    }
    throw new Error("Unexpected request");
  };
  return { clientId, secretStore, request, replies, device, refreshes };
}
