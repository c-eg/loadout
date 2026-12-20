export interface SecretStore {
  isAvailable(): Promise<boolean>;
  read(): Promise<string | undefined>;
  write(secret: string): Promise<void>;
  remove(): Promise<void>;
}

export interface Credential {
  accessToken: string;
  login: string;
  expiresAt?: number;
  refresh?: { token: string; expiresAt: number };
}

export function isRefreshToken(value: unknown): value is string {
  return typeof value === "string" && /^ghr_[A-Za-z0-9_-]+$/.test(value);
}

export function isAccessToken(value: unknown): value is string {
  return typeof value === "string" && /^ghu_[A-Za-z0-9_-]+$/.test(value);
}

export function isLogin(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
}

export function gitHubCredentials(store: SecretStore) {
  return {
    isAvailable: () => store.isAvailable().catch(() => false),
    async read(): Promise<Credential | undefined> {
      const stored = await store.read();
      if (stored === undefined) return undefined;
      const { accessToken, login, expiresAt, refresh } = JSON.parse(
        stored
      ) as Record<string, unknown>;
      if (
        !isAccessToken(accessToken) ||
        !isLogin(login) ||
        (expiresAt !== undefined &&
          (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt)))
      ) {
        throw new Error("Invalid saved GitHub account.");
      }
      if (refresh === undefined) return { accessToken, login, expiresAt };
      if (
        expiresAt === undefined ||
        !refresh ||
        typeof refresh !== "object" ||
        !("token" in refresh) ||
        !isRefreshToken(refresh.token) ||
        !("expiresAt" in refresh) ||
        typeof refresh.expiresAt !== "number" ||
        !Number.isSafeInteger(refresh.expiresAt)
      )
        throw new Error("Invalid saved GitHub renewal.");
      return {
        accessToken,
        login,
        expiresAt,
        refresh: { token: refresh.token, expiresAt: refresh.expiresAt },
      };
    },
    write({ accessToken, login, expiresAt, refresh }: Credential) {
      return store.write(
        JSON.stringify({ accessToken, login, expiresAt, refresh })
      );
    },
    remove: () => store.remove(),
  };
}
