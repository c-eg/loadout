import type { GitHubObservation } from "./github-rate-limit";

/**
 * GitHub's request limit for one account or for anonymous requests.
 * `resetAt` comes from GitHub. Without it, `estimateUntil` tells Loadout
 * when to discard the count.
 */
export interface Allowance {
  limit?: number;
  remaining?: number;
  resetAt?: number;
  estimateUntil?: number;
  retryAt?: number;
  deferred?: boolean;
  backoffMs?: number;
}

export interface RequestContext {
  time: number;
  /** Whether the request used a token. Authenticated 304s cost no requests. */
  connected: boolean;
}

const minute = 60_000;
export const maxBackoff = 60 * minute;
export const lastDate = 8.64e15;
const reserve = 5;

export function count(value: unknown, max = Number.MAX_SAFE_INTEGER) {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= max
  ) {
    return value;
  }
}

export function windowEnd(entry: Allowance) {
  return entry.resetAt ?? entry.estimateUntil;
}

export function unexpired(
  entry: Allowance | undefined,
  time: number
): Allowance {
  if (!entry) {
    return {};
  }

  const end = windowEnd(entry);

  if (end !== undefined && end <= time) {
    return {
      limit: entry.limit,
      retryAt: entry.retryAt,
      backoffMs: entry.backoffMs,
    };
  }

  return entry;
}

function reportedReset({ resetAt }: GitHubObservation) {
  return count(resetAt, lastDate) || undefined;
}

function isStale(previous: Allowance, observation: GitHubObservation) {
  const resetAt = reportedReset(observation);

  return (
    previous.resetAt !== undefined &&
    resetAt !== undefined &&
    resetAt < previous.resetAt
  );
}

// Without a reported count, budget the GET unless it was a free
// authenticated revalidation.
function estimateRemaining(
  { remaining }: Allowance,
  { notModified }: GitHubObservation,
  connected: boolean
) {
  if (remaining === undefined || (connected && notModified)) {
    return remaining;
  }

  return Math.max(0, remaining - 1);
}

// Concurrent responses from one window can arrive out of order.
function remainingAfter(
  previous: Allowance,
  observation: GitHubObservation,
  connected: boolean
) {
  const { remaining } = observation;

  if (remaining === undefined) {
    return estimateRemaining(previous, observation, connected);
  }

  const resetAt = reportedReset(observation);
  const sameWindow = resetAt !== undefined && previous.resetAt === resetAt;

  return sameWindow && previous.remaining !== undefined
    ? Math.min(remaining, previous.remaining)
    : remaining;
}

/** Updates the request count and reset time while preserving waits and backoff. */
export function updateWindow(
  previous: Allowance,
  observation: GitHubObservation,
  { time, connected }: RequestContext
): Allowance {
  // Never charge a raw file to REST.
  if (observation.resource === "raw" || isStale(previous, observation)) {
    return { ...previous };
  }

  const resetAt = reportedReset(observation);

  return {
    limit: observation.limit ?? previous.limit,
    remaining: remainingAfter(previous, observation, connected),
    resetAt: resetAt && resetAt > time ? resetAt : previous.resetAt,
    retryAt: previous.retryAt,
    deferred: previous.deferred,
    backoffMs: previous.backoffMs,
  };
}

// When an account with nothing left can ask again, or 0 if it has requests
// left or GitHub hasn't said.
function exhaustedUntil(
  previous: Allowance,
  observation: GitHubObservation,
  time: number
) {
  if (observation.remaining !== 0) {
    return 0;
  }

  const known = observation.resource === "rest" ? previous.resetAt : undefined;
  const deadline = reportedReset(observation) ?? known;

  return deadline && deadline > time ? deadline : 0;
}

/** Keeps the latest retry deadline when GitHub refuses a request. */
export function slowDown(
  previous: Allowance,
  observation: GitHubObservation,
  time: number
): Pick<Allowance, "retryAt" | "backoffMs"> {
  const delay = count(observation.retryAfterMs, lastDate - time);
  const reset = exhaustedUntil(previous, observation, time);
  const backoffMs =
    observation.remaining === 0
      ? undefined
      : Math.min(maxBackoff, (previous.backoffMs || minute / 2) * 2);
  const fallback = delay || reset ? 0 : (backoffMs ?? minute);

  return {
    backoffMs,
    retryAt: Math.max(previous.retryAt ?? 0, reset, time + (delay || fallback)),
  };
}

// Whether a request GitHub answered leaves an earlier wait in force, or starts
// one by spending the last request.
function waitAfterAnswer(
  previous: Allowance,
  observation: GitHubObservation,
  time: number
) {
  const reset = exhaustedUntil(previous, observation, time);
  const retryAt = Math.max(previous.retryAt ?? 0, reset);

  return retryAt > time ? retryAt : undefined;
}

function reportsNothing(observation: GitHubObservation) {
  return (
    observation.remaining === undefined &&
    observation.limit === undefined &&
    reportedReset(observation) === undefined
  );
}

/** Applies one reply, returning undefined when there's nothing new to save. */
export function nextAllowance(
  last: Allowance | undefined,
  observation: GitHubObservation,
  context: RequestContext
): Allowance | undefined {
  const { resource, limited } = observation;
  const { time } = context;

  if (resource === "raw" && !limited) {
    return;
  }

  const previous = unexpired(last, time);
  const next = updateWindow(previous, observation, context);

  if (limited) {
    const { retryAt, backoffMs } = slowDown(previous, observation, time);
    next.retryAt = retryAt;
    next.backoffMs = backoffMs;
  } else {
    if (reportsNothing(observation) && next.remaining === previous.remaining) {
      return;
    }

    next.retryAt = waitAfterAnswer(previous, observation, time);
  }

  // Without a reset, learn again when GitHub permits retry or after
  // a minute. Never treat this estimate as a reported window.
  if (next.remaining !== undefined && !next.resetAt) {
    next.estimateUntil = limited ? next.retryAt : time + minute;
  }

  return next;
}

export function needsBatches(branches: number, key: string, limit?: number) {
  return branches + reserve > (limit ?? (key ? 5000 : 60));
}

/** Returns the window end if spending `cost` would dip into the reserve. */
export function blockedUntil(entry: Allowance, cost: number) {
  if (entry.remaining !== undefined && entry.remaining < cost + reserve) {
    return windowEnd(entry);
  }
}
