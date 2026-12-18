import type { GitHubObservation } from "../sources/github-rate-limit";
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

  async function currentKey() {
    const status = await account.getGitHubStatus();
    return status.kind === "signed-in" ? status.login.toLowerCase() : "";
  }

  function save() {
    return guardWrite(() => writeJsonFileAtomically(path, [...entries]));
  }

  return {
    async current() {
      await loaded;
      const key = await currentKey();
      return { ...unexpired(entries.get(key), now()), anonymous: !key };
    },
    async checkSucceeded() {
      // A successful lookup can precede another secondary limit later in
      // the same check. Only a completed check breaks the failure streak.
      const key = await currentKey();
      const previous = entries.get(key);
      if (!previous?.backoffMs || (previous.retryAt ?? 0) > now()) return;
      entries.set(key, { ...previous, backoffMs: undefined });
      await save();
    },
    beforeRequest(login?: string) {
      const retryAt = entries.get(login?.toLowerCase() ?? "")?.retryAt;
      if (retryAt && retryAt > now()) throw new GitHubRateLimitError(retryAt);
    },
    async observe(observation: GitHubObservation, login?: string) {
      const { remaining, limit, limited, resource } = observation;
      const resetAt = count(observation.resetAt, lastDate);
      const exhausted = remaining === 0;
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
      const deadline =
        resetAt ?? (resource === "rest" ? previous.resetAt : undefined);
      const reset = exhausted && deadline && deadline > time ? deadline : 0;
      if (limited) {
        const delay = count(observation.retryAfterMs, lastDate - time);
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
          next.retryAt = undefined;
        }
        if (reset) next.retryAt = Math.max(next.retryAt ?? 0, reset);
        if (
          remaining === undefined &&
          limit === undefined &&
          resetAt === undefined
        )
          return;
      }
      entries.set(key, next);
      await save();
      return limited ? next.retryAt : undefined;
    },
  };
}
export type GitHubAllowance = ReturnType<typeof openGitHubAllowance>;
