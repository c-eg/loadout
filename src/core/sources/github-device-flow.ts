export const gitHubVerificationUrl = "https://github.com/login/device";

export type GitHubFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface DeviceGrant {
  deviceCode: string;
  userCode: string;
  nextPoll: number;
  interval: number;
  expiresAt: number;
}

export interface Credential {
  accessToken: string;
  login: string;
  expiresAt?: number;
}

function positiveSeconds(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 86400
  );
}

function isAccessToken(value: unknown): value is string {
  return typeof value === "string" && /^ghu_[A-Za-z0-9_-]+$/.test(value);
}

function isLogin(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
}

export function parseCredential(stored: string): Credential {
  const value = JSON.parse(stored) as Record<string, unknown>;
  if (!isAccessToken(value.accessToken) || !isLogin(value.login)) {
    throw new Error("Invalid GitHub account.");
  }
  if (
    value.expiresAt !== undefined &&
    (typeof value.expiresAt !== "number" ||
      !Number.isSafeInteger(value.expiresAt))
  ) {
    throw new Error("Invalid GitHub token expiration.");
  }
  return {
    accessToken: value.accessToken,
    login: value.login,
    expiresAt: value.expiresAt,
  };
}

export function createDeviceFlow(clientId: string, request: GitHubFetch) {
  async function json(url: string, init: RequestInit, signal: AbortSignal) {
    const response = await request(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    });
    if (!response.ok) throw new Error("GitHub request failed.");
    return (await response.json()) as Record<string, unknown>;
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
      const accessToken = result.access_token;
      if (
        result.error ||
        !isAccessToken(accessToken) ||
        result.token_type !== "bearer" ||
        result.scope !== ""
      ) {
        throw new Error("Invalid GitHub authorization.");
      }
      if (
        result.expires_in !== undefined &&
        !positiveSeconds(result.expires_in)
      )
        throw new Error("Invalid GitHub token expiration.");
      const expiresAt =
        result.expires_in === undefined
          ? undefined
          : Date.now() + result.expires_in * 1000;
      const { login } = await json(
        "https://api.github.com/user",
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": "loadout",
            Accept: "application/vnd.github+json",
          },
        },
        signal
      );
      if (!isLogin(login)) throw new Error("Invalid GitHub account.");
      return { accessToken, login, expiresAt };
    },
  };
}
