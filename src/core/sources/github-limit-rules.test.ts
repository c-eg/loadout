import { describe, expect, it } from "vitest";
import {
  count,
  needsBatches,
  nextAllowance,
  blockedUntil,
  slowDown,
  updateWindow,
  type Allowance,
  type RequestContext,
} from "./github-limit-rules";
import type { GitHubObservation } from "./github-rate-limit";

const time = 1_000_000;
const minute = 60_000;
const resetAt = time + 10 * minute;
const anonymous: RequestContext = { time, connected: false };
const connected: RequestContext = { time, connected: true };

function reply(reported: Partial<GitHubObservation> = {}): GitHubObservation {
  return { resource: "rest", notModified: false, limited: false, ...reported };
}

interface WindowCase {
  name: string;
  previous?: Allowance;
  reported?: Partial<GitHubObservation>;
  context?: RequestContext;
  expected: Allowance;
}

describe("the window GitHub reports", () => {
  it.each<WindowCase>([
    {
      name: "starts from the first reply",
      reported: { limit: 60, remaining: 59, resetAt },
      expected: { limit: 60, remaining: 59, resetAt },
    },
    {
      name: "keeps the lower count when replies from one window arrive out of order",
      previous: { limit: 60, remaining: 40, resetAt },
      reported: { limit: 60, remaining: 42, resetAt },
      expected: { limit: 60, remaining: 40, resetAt },
    },
    {
      name: "takes the lower count from a newer reply in the same window",
      previous: { limit: 60, remaining: 40, resetAt },
      reported: { limit: 60, remaining: 38, resetAt },
      expected: { limit: 60, remaining: 38, resetAt },
    },
    {
      name: "ignores a late reply from an earlier window",
      previous: { limit: 60, remaining: 59, resetAt },
      reported: { limit: 50, remaining: 3, resetAt: resetAt - 1 },
      expected: { limit: 60, remaining: 59, resetAt },
    },
    {
      name: "takes a higher count and limit once a later window starts",
      previous: { limit: 60, remaining: 3, resetAt },
      reported: { limit: 100, remaining: 99, resetAt: resetAt + 1 },
      expected: { limit: 100, remaining: 99, resetAt: resetAt + 1 },
    },
    {
      name: "takes a higher count when neither reply has a reset",
      previous: { remaining: 5, estimateUntil: time + 1 },
      reported: { remaining: 40 },
      expected: { remaining: 40 },
    },
    {
      name: "takes the first count reported for a window it already knew",
      previous: { resetAt },
      reported: { remaining: 40, resetAt },
      expected: { remaining: 40, resetAt },
    },
    {
      name: "keeps the known reset and limit when a reply has neither",
      previous: { limit: 60, remaining: 40, resetAt },
      reported: { remaining: 41 },
      expected: { limit: 60, remaining: 41, resetAt },
    },
    {
      name: "keeps the count but not a reset that has already passed",
      reported: { remaining: 12, resetAt: time },
      expected: { remaining: 12 },
    },
    {
      name: "treats a zero reset as missing",
      previous: { remaining: 40, resetAt },
      reported: { remaining: 12, resetAt: 0 },
      expected: { remaining: 12, resetAt },
    },
    {
      name: "treats a reset beyond the last valid date as missing",
      previous: { remaining: 40, resetAt },
      reported: { remaining: 12, resetAt: 8.64e15 + 1 },
      expected: { remaining: 12, resetAt },
    },
    {
      name: "charges one request when the count is missing",
      previous: { limit: 60, remaining: 40, resetAt },
      expected: { limit: 60, remaining: 39, resetAt },
    },
    {
      name: "never estimates below zero",
      previous: { remaining: 0, resetAt },
      expected: { remaining: 0, resetAt },
    },
    {
      name: "has no count to estimate from before GitHub reports one",
      reported: { limit: 60 },
      expected: { limit: 60 },
    },
    {
      name: "doesn't charge a connected account for a 304",
      previous: { remaining: 40, resetAt },
      reported: { notModified: true },
      context: connected,
      expected: { remaining: 40, resetAt },
    },
    {
      name: "charges a connected account for a changed reply",
      previous: { remaining: 40, resetAt },
      context: connected,
      expected: { remaining: 39, resetAt },
    },
    {
      name: "charges an anonymous 304",
      previous: { remaining: 40, resetAt },
      reported: { notModified: true },
      expected: { remaining: 39, resetAt },
    },
    {
      name: "believes the count on a connected account's 304",
      previous: { remaining: 40, resetAt },
      reported: { notModified: true, remaining: 35, resetAt },
      context: connected,
      expected: { remaining: 35, resetAt },
    },
    {
      name: "never charges a raw file to REST",
      previous: { limit: 60, remaining: 40, resetAt },
      reported: { resource: "raw", limited: true, limit: 9, remaining: 0 },
      expected: { limit: 60, remaining: 40, resetAt },
    },
    {
      name: "keeps the wait, backoff and deferral, and drops the old estimate",
      previous: {
        remaining: 40,
        estimateUntil: time + 1,
        retryAt: time + 2,
        backoffMs: minute,
        deferred: true,
      },
      reported: { remaining: 30 },
      expected: {
        remaining: 30,
        retryAt: time + 2,
        backoffMs: minute,
        deferred: true,
      },
    },
  ])("$name", ({ previous = {}, reported, context = anonymous, expected }) => {
    expect(updateWindow(previous, reply(reported), context)).toEqual(expected);
  });
});

interface SlowDownCase {
  name: string;
  previous?: Allowance;
  reported?: Partial<GitHubObservation>;
  expected: Pick<Allowance, "retryAt" | "backoffMs">;
}

describe("a reply that asks Loadout to slow down", () => {
  it.each<SlowDownCase>([
    {
      name: "waits a minute after a first secondary limit",
      expected: { retryAt: time + minute, backoffMs: minute },
    },
    {
      name: "doubles the wait after another secondary limit",
      previous: { backoffMs: minute },
      expected: { retryAt: time + 2 * minute, backoffMs: 2 * minute },
    },
    {
      name: "stops growing the wait at an hour",
      previous: { backoffMs: 32 * minute },
      expected: { retryAt: time + 60 * minute, backoffMs: 60 * minute },
    },
    {
      name: "stays at an hour once there",
      previous: { backoffMs: 60 * minute },
      expected: { retryAt: time + 60 * minute, backoffMs: 60 * minute },
    },
    {
      name: "follows GitHub's own delay, and still counts towards the backoff",
      previous: { backoffMs: minute },
      reported: { retryAfterMs: 30_000 },
      expected: { retryAt: time + 30_000, backoffMs: 2 * minute },
    },
    {
      name: "falls back to the backoff when GitHub's delay is zero",
      reported: { retryAfterMs: 0 },
      expected: { retryAt: time + minute, backoffMs: minute },
    },
    {
      name: "falls back to the backoff when GitHub's delay ends after the last valid date",
      reported: { retryAfterMs: 8.64e15 },
      expected: { retryAt: time + minute, backoffMs: minute },
    },
    {
      name: "doesn't wait for the reset while requests remain",
      previous: { remaining: 7, resetAt },
      reported: { remaining: 6, resetAt },
      expected: { retryAt: time + minute, backoffMs: minute },
    },
    {
      name: "waits for the reset when exhausted, ending the backoff",
      previous: { backoffMs: 4 * minute },
      reported: { remaining: 0, resetAt },
      expected: { retryAt: resetAt },
    },
    {
      name: "waits only until the reset when that is sooner than a minute",
      reported: { remaining: 0, resetAt: time + 20_000 },
      expected: { retryAt: time + 20_000 },
    },
    {
      name: "waits for the reset when GitHub's delay is shorter",
      reported: { remaining: 0, resetAt, retryAfterMs: 30_000 },
      expected: { retryAt: resetAt },
    },
    {
      name: "waits for GitHub's delay when the reset is sooner",
      reported: { remaining: 0, resetAt, retryAfterMs: 20 * minute },
      expected: { retryAt: time + 20 * minute },
    },
    {
      name: "waits for the reset it already knew when exhausted without one",
      previous: { resetAt },
      reported: { remaining: 0 },
      expected: { retryAt: resetAt },
    },
    {
      name: "waits a minute when exhausted without any known reset",
      previous: { backoffMs: 4 * minute },
      reported: { remaining: 0 },
      expected: { retryAt: time + minute },
    },
    {
      name: "waits a minute when exhausted with a reset that has passed",
      reported: { remaining: 0, resetAt: time },
      expected: { retryAt: time + minute },
    },
    {
      name: "doesn't hold a raw file to the REST reset",
      previous: { resetAt },
      reported: { resource: "raw", remaining: 0 },
      expected: { retryAt: time + minute },
    },
    {
      name: "never shortens an earlier wait",
      previous: { retryAt: time + 5 * minute },
      reported: { retryAfterMs: 30_000 },
      expected: { retryAt: time + 5 * minute, backoffMs: minute },
    },
  ])("$name", ({ previous = {}, reported, expected }) => {
    expect(
      slowDown(previous, reply({ limited: true, ...reported }), time)
    ).toEqual(expected);
  });
});

interface ReplyCase {
  name: string;
  last?: Allowance;
  reported?: Partial<GitHubObservation>;
  context?: RequestContext;
  // Undefined when the reply teaches Loadout nothing worth saving.
  expected: Allowance | undefined;
}

describe("what Loadout knows after a reply", () => {
  it.each<ReplyCase>([
    {
      name: "learns nothing from a reply without numbers",
      expected: undefined,
    },
    {
      name: "learns nothing from an invalid reset",
      reported: { resetAt: 0 },
      expected: undefined,
    },
    {
      name: "waits for the reset when a reply repeats that none are left",
      last: { remaining: 0, resetAt },
      reported: { remaining: 0 },
      expected: { remaining: 0, resetAt, retryAt: resetAt },
    },
    {
      name: "learns nothing from a raw file, whatever it reports",
      last: { remaining: 40, resetAt },
      reported: { resource: "raw", limit: 60, remaining: 3, resetAt },
      expected: undefined,
    },
    {
      name: "learns nothing from a connected account's 304 without numbers",
      last: { remaining: 40, resetAt },
      reported: { notModified: true },
      context: connected,
      expected: undefined,
    },
    {
      name: "saves the estimate after an anonymous 304 without numbers",
      last: { remaining: 40, resetAt },
      reported: { notModified: true },
      expected: { remaining: 39, resetAt },
    },
    {
      name: "learns nothing once the estimate has reached zero",
      last: { remaining: 0, resetAt },
      expected: undefined,
    },
    {
      name: "trusts a count without a reset for a minute",
      reported: { remaining: 5 },
      expected: { remaining: 5, estimateUntil: time + minute },
    },
    {
      name: "trusts a count without a reset until a refused request can be retried",
      reported: { limited: true, remaining: 5, retryAfterMs: 90_000 },
      expected: {
        remaining: 5,
        retryAt: time + 90_000,
        backoffMs: minute,
        estimateUntil: time + 90_000,
      },
    },
    {
      name: "forgets the count, reset and deferral of a window that has ended",
      last: { limit: 60, remaining: 3, resetAt: time, deferred: true },
      reported: { limit: 60 },
      expected: { limit: 60 },
    },
    {
      name: "forgets an estimate that has ended",
      last: { limit: 60, remaining: 3, estimateUntil: time },
      expected: undefined,
    },
    {
      name: "keeps the count when a reply from an earlier window is late",
      last: { limit: 60, remaining: 59, resetAt },
      reported: { limit: 60, remaining: 0, resetAt: time - 1 },
      expected: { limit: 60, remaining: 59, resetAt },
    },
    {
      name: "waits for the reset once a successful reply spends the last request",
      reported: { limit: 60, remaining: 0, resetAt },
      expected: { limit: 60, remaining: 0, resetAt, retryAt: resetAt },
    },
    {
      name: "keeps a longer wait when a successful reply spends the last request",
      last: { retryAt: resetAt + minute },
      reported: { remaining: 0, resetAt },
      expected: { remaining: 0, resetAt, retryAt: resetAt + minute },
    },
    {
      name: "keeps a wait that hasn't ended after a successful reply",
      last: { retryAt: time + 1, backoffMs: minute },
      reported: { remaining: 40, resetAt },
      expected: {
        remaining: 40,
        resetAt,
        retryAt: time + 1,
        backoffMs: minute,
      },
    },
    {
      name: "clears a wait that has ended, but not the backoff",
      last: { retryAt: time, backoffMs: minute },
      reported: { remaining: 40, resetAt },
      expected: { remaining: 40, resetAt, backoffMs: minute },
    },
    {
      name: "keeps growing the backoff after the window has ended",
      last: { remaining: 3, resetAt: time, retryAt: time, backoffMs: minute },
      reported: { limited: true },
      expected: { retryAt: time + 2 * minute, backoffMs: 2 * minute },
    },
    {
      name: "keeps the limit and an active wait after a window has ended",
      last: {
        limit: 100,
        remaining: 3,
        resetAt: time,
        retryAt: time + 5 * minute,
        deferred: true,
      },
      reported: { resetAt },
      expected: { limit: 100, resetAt, retryAt: time + 5 * minute },
    },
    {
      name: "ends the backoff when a refused request has none left",
      last: { backoffMs: 4 * minute },
      reported: { limited: true, remaining: 0, resetAt },
      expected: { remaining: 0, resetAt, retryAt: resetAt },
    },
    {
      name: "keeps the REST window when a raw file is refused",
      last: { limit: 60, remaining: 40, resetAt, deferred: true },
      reported: { resource: "raw", limited: true, retryAfterMs: 90_000 },
      expected: {
        limit: 60,
        remaining: 40,
        resetAt,
        deferred: true,
        retryAt: time + 90_000,
        backoffMs: minute,
      },
    },
  ])("$name", ({ last, reported, context = anonymous, expected }) => {
    // Frozen, so changing the last known allowance in place would throw.
    expect(
      nextAllowance(last && Object.freeze(last), reply(reported), context)
    ).toEqual(expected);
  });
});

describe("the five requests kept in reserve", () => {
  it.each([
    { name: "anonymously", key: "", limit: undefined, fits: 55 },
    {
      name: "as a connected account",
      key: "ada",
      limit: undefined,
      fits: 4995,
    },
    { name: "within a reported limit", key: "ada", limit: 100, fits: 95 },
  ])("fits $fits branches into one window $name", ({ key, limit, fits }) => {
    expect(needsBatches(fits, key, limit)).toBe(false);
    expect(needsBatches(fits + 1, key, limit)).toBe(true);
  });

  it.each<{ name: string; entry: Allowance; expected?: number }>([
    {
      name: "allows a cost that leaves five",
      entry: { remaining: 8, resetAt },
    },
    {
      name: "waits for the reset when fewer than five would be left",
      entry: { remaining: 7, resetAt },
      expected: resetAt,
    },
    {
      name: "waits for the estimate to end when there is no reset",
      entry: { remaining: 7, estimateUntil: time + minute },
      expected: time + minute,
    },
    { name: "allows any cost while the count is unknown", entry: { resetAt } },
  ])("$name", ({ entry, expected }) => {
    expect(blockedUntil(entry, 3)).toBe(expected);
  });
});

describe("a number from GitHub or a saved file", () => {
  it.each([
    [0, 0],
    [10, 10],
    [11, undefined],
    [-1, undefined],
    [1.5, undefined],
    [NaN, undefined],
    ["5", undefined],
  ])("reads %s, with a maximum of 10, as %s", (value, expected) => {
    expect(count(value, 10)).toBe(expected);
  });
});
