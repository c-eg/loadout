import type { GitHubConnection } from "../api";
import {
  needsBatches,
  nextAllowance,
  blockedUntil,
  unexpired,
  windowEnd,
  type Allowance,
} from "./github-limit-rules";
import type { GitHubObservation } from "./github-rate-limit";
import type { SourceAdapter } from "./source-adapter";

export class GitHubReserveError extends Error {
  constructor(
    readonly key: string,
    readonly retryAt: number
  ) {
    super("GitHub limits how often Loadout can check.");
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

/**
 * Keys are lower-case logins or the empty string for anonymous requests.
 * Never use tokens as keys because Loadout saves this map to disk.
 */
export type Allowances = Map<string, Allowance>;

export interface SavedGitHubAllowances {
  read(): Promise<Allowances>;
  save(entries: Allowances): Promise<void>;
}

interface GitHubAllowanceOptions {
  saved: SavedGitHubAllowances;
  connection: GitHubConnection;
  now: () => number;
  createSourceAdapter: CreateSourceAdapter;
}

/** Shares each account's remaining requests across checks and downloads. */
export function openGitHubAllowance({
  saved,
  connection,
  now,
  createSourceAdapter,
}: GitHubAllowanceOptions) {
  const entries: Allowances = new Map();
  const inFlight = new Map<string, number>();
  const loaded = saved.read().then((found) => {
    for (const [key, entry] of found) {
      entries.set(key, entry);
    }
  });

  async function currentKey() {
    const status = await connection.getGitHubStatus();

    return "login" in status ? status.login.toLowerCase() : "";
  }

  // Enforce each response immediately in memory. Coalesce the disk writes at
  // the end of a check, discovery or download, including interrupted work.
  let dirty = false;
  let writing = Promise.resolve();

  function flush() {
    if (!dirty) {
      return writing;
    }

    dirty = false;
    writing = saved.save(entries).catch(() => {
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
    const pending = inFlight.get(key) ?? 0;
    const end = blockedUntil(entry, cost + pending);

    if (end) {
      throw new GitHubReserveError(key, end);
    }
  }

  const requests = {
    beforeRequest(login, mode) {
      const key = login?.toLowerCase() ?? "";
      const time = now();
      const pending = inFlight.get(key) ?? 0;

      if (mode === "check") {
        const entry = unexpired(entries.get(key), time);

        if (entry.retryAt && entry.retryAt > time) {
          throw new GitHubRateLimitError(entry.retryAt);
        }

        requireBudget(key, entry, 1);
      }

      // Count parallel downloads before dispatch. Only GitHub can tell us
      // whether a conditional request actually used the allowance.
      inFlight.set(key, pending + 1);

      return () => {
        const left = (inFlight.get(key) ?? 1) - 1;

        if (left) {
          inFlight.set(key, left);
        } else {
          inFlight.delete(key);
        }
      };
    },
    async observe(observation, login, scope?: SourceOperation) {
      // Return before waiting, or a sibling's rate limit can be reported in
      // place of the download that failed first.
      if (observation.resource === "raw" && !observation.limited) {
        return;
      }

      await loaded;
      // Attribute late responses to the account that actually sent the request.
      const key = login?.toLowerCase() ?? "";
      const next = nextAllowance(entries.get(key), observation, {
        time: now(),
        connected: !!key,
      });

      if (!next) {
        return;
      }

      entries.set(key, next);
      dirty = true;

      // A manual batch can fail before sibling requests report their limits.
      if (scope?.finished) {
        await flush();
      } else if (scope) {
        scope.changed = true;
      }

      return observation.limited ? next.retryAt : undefined;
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
      if (branches && !needsBatches(branches, entry.key, entry.limit)) {
        requireBudget(entry.key, entry, branches);
      }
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

      if (!previous?.backoffMs || (previous.retryAt ?? 0) > now()) {
        return;
      }

      entries.set(key, { ...previous, backoffMs: undefined });
      dirty = true;
    },
  };
}

export type GitHubAllowance = ReturnType<typeof openGitHubAllowance>;
