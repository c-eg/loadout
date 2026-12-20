import {
  isAccessToken,
  isLogin,
  isRefreshToken,
  type Credential,
} from "./github-credentials";

export const gitHubVerificationUrl = "https://github.com/login/device";

export type GitHubFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface DeviceGrant {
  deviceCode: string;
  userCode: string;
  nextPoll: number;
  interval: number;
  expiresAt: number;
}

function positiveSeconds(value: unknown, maximum = 86400): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= maximum
  );
}

function readTokens(
  result: Record<string, unknown>
): Omit<Credential, "login"> {
  const {
    access_token: accessToken,
    expires_in: lifetime,
    refresh_token: token,
    refresh_token_expires_in: refreshLifetime,
  } = result;
  if (
    result.error ||
    !isAccessToken(accessToken) ||
    result.token_type !== "bearer" ||
    result.scope !== "" ||
    (lifetime !== undefined && !positiveSeconds(lifetime))
  )
    throw new Error("Invalid GitHub authorization.");

  const now = Date.now();
  const expiresAt = lifetime === undefined ? undefined : now + lifetime * 1000;
  if (token === undefined && refreshLifetime === undefined)
    return { accessToken, expiresAt };
  if (
    expiresAt === undefined ||
    !isRefreshToken(token) ||
    !positiveSeconds(refreshLifetime, 366 * 86400)
  )
    throw new Error("Invalid GitHub renewal.");
  return {
    accessToken,
    expiresAt,
    refresh: { token, expiresAt: now + refreshLifetime * 1000 },
  };
}

export function createDeviceFlow(clientId: string, request: GitHubFetch) {
  async function json(url: string, init: RequestInit, signal: AbortSignal) {
    const response = await request(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    });
    if (!response.ok && response.status !== 400)
      throw new Error("GitHub request failed.");
    const result = (await response.json()) as Record<string, unknown>;
    if (!response.ok && result.error !== "bad_refresh_token")
      throw new Error("GitHub request failed.");
    return result;
  }

  function post(
    path: string,
    fields: Record<string, string>,
    signal: AbortSignal
  ) {
    return json(
      `https://github.com/login/${path}`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "loadout",
        },
        body: new URLSearchParams({
          client_id: clientId,
          ...fields,
        }).toString(),
      },
      signal
    );
  }

  return {
    async start(signal: AbortSignal): Promise<DeviceGrant> {
      const code = await post("device/code", {}, signal);
      if (
        code.verification_uri !== gitHubVerificationUrl ||
        typeof code.device_code !== "string" ||
        !/^[A-Za-z0-9_-]{40}$/.test(code.device_code) ||
        typeof code.user_code !== "string" ||
        !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code.user_code) ||
        !positiveSeconds(code.interval) ||
        !positiveSeconds(code.expires_in)
      ) {
        throw new Error("Invalid GitHub sign-in code.");
      }
      const interval = code.interval * 1000;
      return {
        deviceCode: code.device_code,
        userCode: code.user_code,
        nextPoll: Date.now() + interval,
        interval,
        expiresAt: Date.now() + code.expires_in * 1000,
      };
    },

    async poll(
      grant: DeviceGrant,
      signal: AbortSignal
    ): Promise<Credential | "pending" | "expired" | "denied"> {
      const result = await post(
        "oauth/access_token",
        {
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: grant.deviceCode,
        },
        signal
      );
      signal.throwIfAborted();
      if (result.error === "expired_token" || Date.now() >= grant.expiresAt)
        return "expired";
      if (result.error === "access_denied") return "denied";
      if (result.error === "slow_down") {
        grant.interval = Math.max(
          grant.interval + 5000,
          positiveSeconds(result.interval) ? result.interval * 1000 : 0
        );
      }
      if (
        result.error === "authorization_pending" ||
        result.error === "slow_down"
      ) {
        grant.nextPoll = Date.now() + grant.interval;
        return "pending";
      }
      const tokens = readTokens(result);
      const { login } = await json(
        "https://api.github.com/user",
        {
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            "User-Agent": "loadout",
            Accept: "application/vnd.github+json",
          },
        },
        signal
      );
      if (!isLogin(login)) throw new Error("Invalid GitHub account.");
      return { ...tokens, login };
    },

    async refresh(token: string, signal: AbortSignal) {
      const result = await post(
        "oauth/access_token",
        {
          grant_type: "refresh_token",
          refresh_token: token,
        },
        signal
      );
      if (result.error === "bad_refresh_token") return undefined;
      const tokens = readTokens(result);
      if (!tokens.refresh) throw new Error("Missing GitHub renewal.");
      return tokens;
    },
  };
}
