import type {
  UpdateCheckInterruption,
  UpdateCheckProgress,
  UpdateSettings,
} from "../api";
import type { GitHubAllowance } from "../sources/github-allowance";
import type { CheckedSkill, LastCheck } from "./update-history-file";

const retryDelayMs = 15 * 60_000;
const checkCooldownMs = 60_000;
const intervalMs = { "6h": 6 * 3_600_000, daily: 24 * 3_600_000 };

export function cooldownAfter(at: number): number {
  return at + checkCooldownMs;
}

export function checkIsDue(
  frequency: UpdateSettings["frequency"],
  lastCheck: LastCheck | undefined,
  now: number
): boolean {
  if (frequency === "manual") {
    return false;
  }

  if (!lastCheck) {
    return true;
  }

  const interval =
    lastCheck.outcome === "retry" ? retryDelayMs : intervalMs[frequency];

  return now - lastCheck.at >= interval;
}

// Whether a check can start now or, if not, what it waits for. The longest wait
// is the one that counts.
export function findWait(
  {
    retryAt: limitedUntil,
    reserveUntil,
    anonymous,
  }: Awaited<ReturnType<GitHubAllowance["current"]>>,
  lastCheck: LastCheck | undefined,
  interruption: UpdateCheckInterruption | undefined,
  now: number
): UpdateCheckProgress {
  const retryAt = Math.max(limitedUntil ?? 0, reserveUntil ?? 0);
  const cooldown =
    lastCheck?.outcome === "completed" ? lastCheck.cooldownUntil : undefined;

  if (
    retryAt >
    Math.max(
      now,
      cooldown ?? 0,
      interruption?.reason === "network" ? interruption.retryAt : 0
    )
  ) {
    return {
      kind: "waiting",
      reason: retryAt === limitedUntil ? "github" : "reserve",
      retryAt,
      anonymous,
      interruption,
    };
  }

  if (
    interruption?.reason === "network" &&
    interruption.retryAt > now &&
    (cooldown === undefined || interruption.retryAt > cooldown)
  ) {
    return {
      kind: "waiting",
      reason: interruption.reason,
      retryAt: interruption.retryAt,
      interruption,
    };
  }

  if (cooldown !== undefined && cooldown > now) {
    return {
      kind: "waiting",
      reason: "cooldown",
      retryAt: cooldown,
      interruption,
    };
  }

  return { kind: "idle", interruption };
}

export function afterCompleted(at: number, newest: CheckedSkill[]): LastCheck {
  return {
    at,
    finishedAt: at,
    newest,
    outcome: "completed",
    cooldownUntil: cooldownAfter(at),
  };
}

// A manual failure leaves an existing schedule intact. Without a previous check,
// start the normal interval instead of retrying on focus. Either way, what the
// last one covered may be out of date.
export function afterUnfinished(
  at: number,
  due: boolean,
  lastCheck: LastCheck | undefined,
  interruption: LastCheck["interruption"]
): LastCheck {
  const schedule = due
    ? { at, finishedAt: lastCheck?.finishedAt, outcome: "retry" as const }
    : (lastCheck ?? { at, outcome: "completed" as const });

  return { ...schedule, newest: undefined, interruption };
}
