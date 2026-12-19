import type { GitHubObservation } from "../sources/github-rate-limit";
import type { GitHubAccount } from "../api";
import type { SourceAdapter } from "../sources/source-adapter";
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

type RequestMode = "check" | "manual";

interface SourceOperation {
  changed: boolean;
  finished: boolean;
}

export interface GitHubRequestAllowance {
  beforeRequest(login: string | undefined, mode: RequestMode): () => void;
  observe(
    observation: GitHubObservation,
    login?: string
  ): Promise<number | undefined>;
}

export type CreateSourceAdapter = (
  allowance: GitHubRequestAllowance,
  mode: RequestMode
) => SourceAdapter;

export function openGitHubAllowance(
  path: string,
  account: GitHubAccount,
  now: () => number,
  createSourceAdapter: CreateSourceAdapter,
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

  async function currentKey() {
    const status = await account.getGitHubStatus();
    return status.kind === "signed-in" ? status.login.toLowerCase() : "";
  }

  // Enforce each response immediately in memory. Coalesce the disk writes at
  // the end of a check, discovery or download, including interrupted work.
  let dirty = false;
  let writing = Promise.resolve();
  function flush() {
    if (!dirty) return writing;
    dirty = false;
    writing = guardWrite(() =>
      writeJsonFileAtomically(path, [...entries], {
        retryDelaysMs: [20, 50, 100],
      })
    ).catch(() => {
      // An unwritable cache must not fail Add Skill or Update. Try again later.
      dirty = true;
    });
    return writing;
  }

  async function current() {
    await loaded;
    const key = await currentKey();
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

  const requests = {
    beforeRequest(login, mode) {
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
    async observe(observation, login, scope?: SourceOperation) {
      const { remaining, limit, limited, resource } = observation;
      const resetAt = count(observation.resetAt, lastDate) || undefined;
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
      // Without a reported count, budget the GET unless it was a free
      // authenticated revalidation. Never charge a raw file to REST.
      const estimated =
        previous.remaining === undefined || (login && observation.notModified)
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
          next.remaining === previous.remaining &&
          limit === undefined &&
          resetAt === undefined
        )
          return;
      }
      // Without a reset, learn again when GitHub permits retry or after
      // a minute. Never treat this estimate as a reported window.
      if (next.remaining !== undefined && !next.resetAt)
        next.estimateUntil = limited ? next.retryAt : time + minute;
      entries.set(key, next);
      dirty = true;
      // A manual batch can fail before sibling requests report their limits.
      if (scope?.finished) await flush();
      else if (scope) scope.changed = true;
      return limited ? next.retryAt : undefined;
    },
  } satisfies GitHubRequestAllowance;

  return {
    current,
    compareUrl: createSourceAdapter(requests, "manual").compareUrl,
    async runSourceOperation<T>(
      mode: RequestMode,
      operation: (adapter: SourceAdapter) => Promise<T>
    ): Promise<T> {
      const scope = { changed: false, finished: false };
      const adapter = createSourceAdapter(
        {
          beforeRequest: requests.beforeRequest,
          observe: (observation, login) =>
            requests.observe(observation, login, scope),
        },
        mode
      );
      try {
        return await operation(adapter);
      } finally {
        // Include responses received during a save without waiting for the network.
        do {
          scope.changed = false;
          await flush();
        } while (scope.changed);
        scope.finished = true;
      }
    },
    preflight(entry: Awaited<ReturnType<typeof current>>, branches: number) {
      if (branches && !needsBatches(branches, entry.key, entry.limit))
        requireBudget(entry.key, entry, branches);
    },
    defer({ key }: GitHubReserveError, branches: number) {
      const entry = entries.get(key);
      entries.set(key, { ...entry, deferred: true });
      dirty = true;
      return needsBatches(branches, key, entry?.limit)
        ? "oversized"
        : "reserve";
    },
    async checkSucceeded() {
      // A successful lookup can precede another secondary limit later in
      // the same check. Only a completed check breaks the failure streak.
      const key = await currentKey();
      const previous = entries.get(key);
      if (!previous?.backoffMs || (previous.retryAt ?? 0) > now()) return;
      entries.set(key, { ...previous, backoffMs: undefined });
      dirty = true;
    },
  };
}
export type GitHubAllowance = ReturnType<typeof openGitHubAllowance>;
