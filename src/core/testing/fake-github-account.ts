import type { SecretStore } from "../sources/github-session";
import type { GitHubFetch } from "../sources/github-device-flow";

export function createFakeGitHubAccount() {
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
  const clientId = "test-app";
  const device = { interval: 5, expires_in: 900 };
  const replies: Record<string, unknown>[] = [];
  const accessToken = "ghu_fixture";
  const deviceCode = "0123456789abcdef0123456789abcdef01234567";
  const request: GitHubFetch = async (url, init) => {
    if (init.redirect !== "error")
      throw new Error("Unexpected redirect policy");
    const headers = new Headers(init.headers);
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
      return Response.json(
        replies.shift() ?? {
          access_token: accessToken,
          expires_in: 28800,
          token_type: "bearer",
          scope: "",
          refresh_token: "ghr_fixture",
        }
      );
    }
    throw new Error("Unexpected request");
  };
  return { clientId, secretStore, request, replies, device };
}
