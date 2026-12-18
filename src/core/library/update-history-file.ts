import type { SkillSource, UpdateCheckInterruption } from "../api";
import type { SourceUpdate } from "../sources/source-adapter";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

interface CheckedRevision {
  installed: SkillSource;
  result: SourceUpdate | { kind: "unavailable"; reason: string };
}

export interface LastCheck {
  at: number;
  outcome: "completed" | "retry";
  cooldownUntil?: number;
  interruption?: UpdateCheckInterruption;
}

interface UpdateHistoryJson {
  lastCheckedAt: number;
  retry?: boolean;
  cooldownUntil?: number;
  interruption?: UpdateCheckInterruption;
  revisions: [string, CheckedRevision][];
}

function readInterruption(value?: UpdateCheckInterruption) {
  if (
    value?.reason === "network" &&
    Number.isFinite(value.retryAt) &&
    typeof value.manual === "boolean" &&
    Number.isSafeInteger(value.checked) &&
    Number.isSafeInteger(value.total) &&
    value.checked >= 0 &&
    value.checked <= value.total
  ) {
    const { reason, retryAt, manual, checked, total } = value;
    return { reason, retryAt, manual, checked, total };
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
          const lastCheck: LastCheck = {
            at: saved.lastCheckedAt,
            outcome: saved.retry === true ? "retry" : "completed",
            interruption: readInterruption(saved.interruption),
            cooldownUntil: Number.isFinite(saved.cooldownUntil)
              ? saved.cooldownUntil
              : undefined,
          };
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
        retry: lastCheck.outcome === "retry",
        cooldownUntil: lastCheck.cooldownUntil,
        interruption: lastCheck.interruption,
        revisions: [...checked],
      } satisfies UpdateHistoryJson);
    },
  };
}

export type UpdateHistoryFile = ReturnType<typeof openUpdateHistoryFile>;
