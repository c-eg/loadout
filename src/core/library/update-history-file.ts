import type { SkillSource } from "../api";
import type { SourceUpdate } from "../sources/source-adapter";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

interface CheckedRevision {
  installed: SkillSource;
  result: SourceUpdate | { kind: "unavailable"; reason: string };
}

interface UpdateHistoryJson {
  lastCheckedAt: number;
  revisions: [string, CheckedRevision][];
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
          return {
            lastCheckedAt: saved.lastCheckedAt,
            checked: new Map(saved.revisions),
          };
        }
      } catch {
        // Fall back to a fresh check.
      }
      return {
        lastCheckedAt: undefined,
        checked: new Map<string, CheckedRevision>(),
      };
    },
    async save(
      lastCheckedAt: number,
      checked: ReadonlyMap<string, CheckedRevision>
    ) {
      await writeJsonFileAtomically(path, {
        lastCheckedAt,
        revisions: [...checked],
      } satisfies UpdateHistoryJson);
    },
  };
}

export type UpdateHistoryFile = ReturnType<typeof openUpdateHistoryFile>;
