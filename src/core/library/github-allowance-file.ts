import type { GitHubAccount } from "../api";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";
import { isLogin } from "../sources/github-credentials";

interface Allowance {
  limit?: number;
  remaining?: number;
  resetAt?: number;
  estimateUntil?: number;
  retryAt?: number;
  deferred?: boolean;
  backoffMs?: number;
}

const minute = 60_000;
const maxBackoff = 60 * minute;
const lastDate = 8.64e15;
const reserve = 5;

function needsBatches(branches: number, key: string, limit?: number) {
  return branches + reserve > (limit ?? (key ? 5000 : 60));
}

export class GitHubReserveError extends Error {
  constructor(
    readonly key: string,
    readonly retryAt: number
  ) {
    super("Check paused to reserve five GitHub requests for other operations.");
  }
}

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

function windowEnd(entry: Allowance) {
  return entry.resetAt ?? entry.estimateUntil;
}

function unexpired(entry: Allowance | undefined, time: number): Allowance {
  if (!entry) return {};
  const end = windowEnd(entry);
  if (end !== undefined && end <= time)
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
  const inFlight = new Map<string, number>();
  const loaded = readJsonFile<[string, Allowance][]>(path, [])
    .then((saved) => {
      for (const [key, value] of saved) {
        if (key === "" || isLogin(key))
          entries.set(key, {
            limit: count(value.limit),
            remaining: count(value.remaining),
            resetAt: count(value.resetAt, lastDate),
            estimateUntil: count(value.estimateUntil, lastDate),
            retryAt: count(value.retryAt, lastDate),
            deferred: value.deferred === true,
            backoffMs: count(value.backoffMs, maxBackoff),
          });
      }
    })
    .catch(() => {
      /* A damaged cache must not prevent checking. */
    });

  async function current() {
    await loaded;
    const status = await account.getGitHubStatus();
    const key = status.kind === "signed-in" ? status.login.toLowerCase() : "";
    const entry = unexpired(entries.get(key), now());
    return {
      ...entry,
      key,
      anonymous: !key,
      reserveUntil: entry.deferred ? windowEnd(entry) : undefined,
    };
  }

  function requireBudget(key: string, entry: Allowance, cost: number) {
    const end = windowEnd(entry);
    const pending = inFlight.get(key) ?? 0;
    if (
      entry.remaining !== undefined &&
      end &&
      entry.remaining < cost + reserve + pending
    )
      throw new GitHubReserveError(key, end);
  }

  return {
    current,
    async preflight(branches: number) {
      const entry = await current();
      if (branches && !needsBatches(branches, entry.key, entry.limit))
        requireBudget(entry.key, entry, branches);
    },
    async defer({ key }: GitHubReserveError, branches: number) {
      const entry = entries.get(key);
      entries.set(key, { ...entry, deferred: true });
      await guardWrite(() => writeJsonFileAtomically(path, [...entries]));
      return needsBatches(branches, key, entry?.limit)
        ? "oversized"
        : "reserve";
    },
    beforeRequest(login: string | undefined, mode: "check" | "manual") {
      const key = login?.toLowerCase() ?? "";
      const time = now();
      const pending = inFlight.get(key) ?? 0;
      if (mode === "check") {
        const entry = unexpired(entries.get(key), time);
        if (entry.retryAt && entry.retryAt > time)
          throw new GitHubRateLimitError(entry.retryAt);
        requireBudget(key, entry, 1);
      }
      // Count parallel downloads before dispatch. Only GitHub can tell us
      // whether a conditional request actually used the allowance.
      inFlight.set(key, pending + 1);
      return () => {
        const left = (inFlight.get(key) ?? 1) - 1;
        if (left) inFlight.set(key, left);
        else inFlight.delete(key);
      };
    },
    async observe(
      response: Response,
      login: string | undefined,
      resource: "rest" | "raw"
    ) {
      const { headers, status } = response;
      const remaining = header(headers.get("x-ratelimit-remaining"));
      const limit = header(headers.get("x-ratelimit-limit"));
      const resetAt =
        count(
          (header(headers.get("x-ratelimit-reset")) ?? NaN) * 1000,
          lastDate
        ) || undefined;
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
      // Without a reported count, budget the GET unless it was a free
      // authenticated revalidation. Never charge a raw file to REST.
      const estimated =
        previous.remaining === undefined || (login && status === 304)
          ? previous.remaining
          : Math.max(0, previous.remaining - 1);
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
                  : (remaining ?? estimated),
              resetAt: resetAt && resetAt > time ? resetAt : previous.resetAt,
              retryAt: previous.retryAt,
              deferred: previous.deferred,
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
          next.remaining === previous.remaining &&
          limit === undefined &&
          resetAt === undefined &&
          !previous.backoffMs
        )
          return;
      }
      // Without a reset, learn again when GitHub permits retry or after
      // a minute. Never treat this estimate as a reported window.
      if (next.remaining !== undefined && !next.resetAt)
        next.estimateUntil = limited ? next.retryAt : time + minute;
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
