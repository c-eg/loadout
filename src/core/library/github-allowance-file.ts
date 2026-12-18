import type { GitHubAccount } from "../api";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";
import { isLogin } from "../sources/github-credentials";

interface Allowance {
  limit?: number;
  remaining?: number;
  resetAt?: number;
  retryAt?: number;
  backoffMs?: number;
}

const minute = 60_000;
const maxBackoff = 60 * minute;
const lastDate = 8.64e15;

export class GitHubRateLimitError extends Error {
  constructor(
    readonly retryAt: number,
    hint = ""
  ) {
    super(
      `GitHub's rate limit has been reached. Wait a while and try again.${hint}`
    );
  }
}

function count(value: unknown, max = Number.MAX_SAFE_INTEGER) {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= max
  )
    return value;
}

function header(value: string | null) {
  return value && /^\d+$/.test(value) ? count(Number(value)) : undefined;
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

function unexpired(entry: Allowance | undefined, time: number): Allowance {
  if (!entry) return {};
  if (entry.resetAt !== undefined && entry.resetAt <= time)
    return {
      limit: entry.limit,
      retryAt: entry.retryAt,
      backoffMs: entry.backoffMs,
    };
  return entry;
}

export function openGitHubAllowance(
  path: string,
  account: GitHubAccount,
  now: () => number,
  guardWrite: (save: () => Promise<void>) => Promise<void>
) {
  // An empty key represents anonymous requests. Account keys never contain tokens.
  const entries = new Map<string, Allowance>();
  const loaded = readJsonFile<[string, Allowance][]>(path, [])
    .then((saved) => {
      for (const [key, value] of saved) {
        if (key === "" || isLogin(key))
          entries.set(key, {
            limit: count(value.limit),
            remaining: count(value.remaining),
            resetAt: count(value.resetAt, lastDate),
            retryAt: count(value.retryAt, lastDate),
            backoffMs: count(value.backoffMs, maxBackoff),
          });
      }
    })
    .catch(() => {
      /* A damaged cache must not prevent checking. */
    });

  return {
    async current() {
      await loaded;
      const status = await account.getGitHubStatus();
      const key = status.kind === "signed-in" ? status.login.toLowerCase() : "";
      return { ...unexpired(entries.get(key), now()), anonymous: !key };
    },
    beforeRequest(login?: string) {
      const retryAt = entries.get(login?.toLowerCase() ?? "")?.retryAt;
      if (retryAt && retryAt > now()) throw new GitHubRateLimitError(retryAt);
    },
    async observe(
      response: Response,
      login: string | undefined,
      resource: "rest" | "raw"
    ) {
      const { headers, status } = response;
      const remaining = header(headers.get("x-ratelimit-remaining"));
      const limit = header(headers.get("x-ratelimit-limit"));
      const resetAt = count(
        (header(headers.get("x-ratelimit-reset")) ?? NaN) * 1000,
        lastDate
      );
      const exhausted = remaining === 0;
      const limited =
        status === 429 ||
        (status === 403 &&
          (exhausted ||
            headers.has("retry-after") ||
            (await limitMessage(response))));
      if (resource === "raw" && !limited) return;
      await loaded;
      // Attribute late responses to the account that actually sent the request.
      const key = login?.toLowerCase() ?? "";
      const time = now();
      const previous = unexpired(entries.get(key), time);
      // Concurrent responses from one window can arrive out of order.
      const stale =
        previous.resetAt !== undefined &&
        resetAt !== undefined &&
        resetAt < previous.resetAt;
      const sameWindow = resetAt !== undefined && previous.resetAt === resetAt;
      const next: Allowance =
        resource === "raw" || stale
          ? { ...previous }
          : {
              limit: limit ?? previous.limit,
              remaining:
                sameWindow &&
                remaining !== undefined &&
                previous.remaining !== undefined
                  ? Math.min(remaining, previous.remaining)
                  : (remaining ?? previous.remaining),
              resetAt: resetAt ?? previous.resetAt,
              retryAt: previous.retryAt,
              backoffMs: previous.backoffMs,
            };
      const reset = exhausted && resetAt && resetAt > time ? resetAt : 0;
      if (limited) {
        const delay = count(
          (header(headers.get("retry-after")) ?? 0) * 1000,
          lastDate - time
        );
        next.backoffMs = exhausted
          ? undefined
          : Math.min(maxBackoff, (previous.backoffMs || minute / 2) * 2);
        const fallback = delay || reset ? 0 : (next.backoffMs ?? minute);
        next.retryAt = Math.max(
          previous.retryAt ?? 0,
          reset,
          time + (delay || fallback)
        );
      } else {
        if ((previous.retryAt ?? 0) <= time) {
          next.backoffMs = undefined;
          next.retryAt = undefined;
        }
        if (reset) next.retryAt = Math.max(next.retryAt ?? 0, reset);
        if (
          remaining === undefined &&
          limit === undefined &&
          resetAt === undefined &&
          !previous.backoffMs
        )
          return;
      }
      entries.set(key, next);
      await guardWrite(() => writeJsonFileAtomically(path, [...entries]));
      if (limited && next.retryAt !== undefined) {
        const { kind } = await account.getGitHubStatus();
        const hint =
          !login && (kind === "signed-out" || kind === "reauthorize")
            ? " Sign in with GitHub in Settings for higher rate limits."
            : "";
        throw new GitHubRateLimitError(next.retryAt, hint);
      }
    },
  };
}
export type GitHubAllowance = ReturnType<typeof openGitHubAllowance>;
