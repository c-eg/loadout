import type { SkillSource, UpdateCheckInterruption } from "../api";
import type { SourceUpdate } from "../sources/source-adapter";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";
import { checkCooldownMs } from "./skill-updates";

interface CheckedRevision {
  installed: SkillSource;
  result: SourceUpdate | { kind: "unavailable"; reason: string };
}

export type SkillProgress = {
  name: string;
  source: SkillSource;
} & (
  | { kind: "unchanged" | "applied" }
  | { kind: "unavailable"; reason: string; account?: string }
  | { kind: "available" | "pending"; commitSha: string; treeSha: string }
);

function validProgress(entry: SkillProgress) {
  if (!entry) return false;
  const { name, source, kind } = entry;
  if (
    kind === "unavailable" &&
    (typeof entry.reason !== "string" ||
      (entry.account !== undefined && typeof entry.account !== "string"))
  )
    return false;
  if (
    (kind === "available" || kind === "pending") &&
    (typeof entry.commitSha !== "string" || typeof entry.treeSha !== "string")
  )
    return false;
  return (
    ["unchanged", "available", "pending", "applied", "unavailable"].includes(
      kind
    ) && validNewest({ name, source })
  );
}

function validNewest({ name, source }: NewestRevision) {
  return (
    typeof name === "string" &&
    typeof source?.repository === "string" &&
    typeof source.path === "string" &&
    typeof source.branch === "string" &&
    typeof source.commitSha === "string" &&
    typeof source.treeSha === "string"
  );
}

type SavedInterruption = Pick<
  UpdateCheckInterruption,
  "reason" | "retryAt" | "manual" | "checked" | "total"
> & { progress: SkillProgress[]; scheduledProgress?: SkillProgress[] };

export type NewestRevision = { name: string; source: SkillSource };

export type LastCheck = {
  at: number;
  // When a check last reached the end. Later ones may have failed.
  finishedAt?: number;
  // The newest revision found of each Skill the last check could reach. Absent
  // once a later one fails.
  newest?: NewestRevision[];
  interruption?: SavedInterruption;
} & ({ outcome: "retry" } | { outcome: "completed"; cooldownUntil?: number });

interface UpdateHistoryJson {
  lastCheckedAt: number;
  finishedAt?: number;
  newest?: NewestRevision[];
  retry?: boolean;
  cooldownUntil?: number;
  interruption?: SavedInterruption;
  revisions: [string, CheckedRevision][];
}

function readProgress(entries?: SkillProgress[]) {
  return Array.isArray(entries) && entries.every(validProgress) ? entries : [];
}

function readInterruption(value?: SavedInterruption) {
  if (
    (value?.reason === "network" ||
      value?.reason === "failed" ||
      value?.reason === "github" ||
      value?.reason === "reserve" ||
      value?.reason === "oversized") &&
    Number.isFinite(value.retryAt) &&
    typeof value.manual === "boolean" &&
    Number.isSafeInteger(value.checked) &&
    Number.isSafeInteger(value.total) &&
    value.checked >= 0 &&
    value.checked <= value.total
  ) {
    const { reason, retryAt, manual, checked, total } = value;
    return {
      reason,
      retryAt,
      manual,
      checked,
      total,
      progress: readProgress(value.progress),
      scheduledProgress:
        value.scheduledProgress && readProgress(value.scheduledProgress),
    };
  }
}

function validRevision([name, { installed, result }]: [
  string,
  CheckedRevision,
]) {
  return (
    typeof name === "string" &&
    typeof installed.repository === "string" &&
    typeof installed.path === "string" &&
    typeof installed.branch === "string" &&
    typeof installed.commitSha === "string" &&
    (result.kind === "unavailable"
      ? typeof result.reason === "string"
      : result.kind === "available" &&
        typeof result.treeSha === "string" &&
        typeof result.commitSha === "string")
  );
}

// A damaged cache must never prevent opening the Library or checking again.
export function openUpdateHistoryFile(path: string) {
  return {
    async read() {
      try {
        const saved = await readJsonFile<UpdateHistoryJson | undefined>(
          path,
          undefined
        );
        if (
          saved &&
          Number.isFinite(saved.lastCheckedAt) &&
          saved.revisions.every(validRevision)
        ) {
          const at = saved.lastCheckedAt;
          // Keep revisions from older histories or a damaged deadline.
          const cooldownUntil =
            saved.cooldownUntil === at + checkCooldownMs
              ? saved.cooldownUntil
              : undefined;
          const interruption = readInterruption(saved.interruption);
          // Older histories only say so through the cooldown it left.
          const finishedAt = Number.isFinite(saved.finishedAt)
            ? saved.finishedAt
            : saved.retry === true || cooldownUntil === undefined
              ? undefined
              : at;
          const newest =
            Array.isArray(saved.newest) &&
            saved.newest.every((entry) => entry && validNewest(entry))
              ? saved.newest
              : undefined;
          const known = { at, finishedAt, newest, interruption };
          const lastCheck: LastCheck =
            saved.retry === true
              ? { ...known, outcome: "retry" }
              : { ...known, outcome: "completed", cooldownUntil };
          return {
            lastCheck,
            checked: new Map(saved.revisions),
          };
        }
      } catch {
        // Fall back to a fresh check.
      }
      return {
        lastCheck: undefined,
        checked: new Map<string, CheckedRevision>(),
      };
    },
    async save(
      lastCheck: LastCheck,
      checked: ReadonlyMap<string, CheckedRevision>
    ) {
      await writeJsonFileAtomically(path, {
        lastCheckedAt: lastCheck.at,
        finishedAt: lastCheck.finishedAt,
        newest: lastCheck.newest,
        retry: lastCheck.outcome === "retry",
        cooldownUntil:
          lastCheck.outcome === "completed"
            ? lastCheck.cooldownUntil
            : undefined,
        interruption: lastCheck.interruption,
        revisions: [...checked],
      } satisfies UpdateHistoryJson);
    },
  };
}

export type UpdateHistoryFile = ReturnType<typeof openUpdateHistoryFile>;
