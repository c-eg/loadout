import { z } from "zod";
import type { SkillSource, UpdateCheckInterruption } from "../api";
import type { SourceUpdate } from "../sources/source-adapter";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";
import type { ManagedSkill } from "./library-manifest-file";
import { cooldownAfter } from "./update-timing";

export interface CheckedRevision {
  installed: SkillSource;
  installation?: string;
  result: SourceUpdate | { kind: "unavailable"; reason: string };
}

export type CheckedSkill = Pick<
  ManagedSkill,
  "name" | "source" | "installation"
>;

export type SkillProgress = CheckedSkill &
  (
    | { kind: "unchanged" | "applied" }
    | { kind: "unavailable"; reason: string; account?: string }
    | { kind: "available" | "pending"; commitSha: string; treeSha: string }
  );

type SavedInterruption = Pick<
  UpdateCheckInterruption,
  "reason" | "retryAt" | "manual" | "checked" | "total"
> & { progress: SkillProgress[]; scheduledProgress?: SkillProgress[] };

export type LastCheck = {
  at: number;
  // When a check last reached the end. Later ones may have failed.
  finishedAt?: number;
  // The newest revision found of each Skill the last check could reach. Absent
  // once a later one fails.
  newest?: CheckedSkill[];
  interruption?: SavedInterruption;
} & ({ outcome: "retry" } | { outcome: "completed"; cooldownUntil?: number });

// What a check found about a Skill is loose, so a save keeps what another
// version wrote.
const skillSourceSchema = z.looseObject({
  repository: z.string(),
  url: z.string(),
  path: z.string(),
  branch: z.string(),
  commitSha: z.string(),
  treeSha: z.string(),
});

const checkedSkillShape = {
  name: z.string(),
  source: skillSourceSchema,
  installation: z.string().optional(),
};

const checkedSkillSchema: z.ZodType<CheckedSkill> =
  z.looseObject(checkedSkillShape);

const skillProgressSchema: z.ZodType<SkillProgress> = z.discriminatedUnion(
  "kind",
  [
    z.looseObject({
      ...checkedSkillShape,
      kind: z.enum(["unchanged", "applied"]),
    }),
    z.looseObject({
      ...checkedSkillShape,
      kind: z.literal("unavailable"),
      reason: z.string(),
      account: z.string().optional(),
    }),
    z.looseObject({
      ...checkedSkillShape,
      kind: z.enum(["available", "pending"]),
      commitSha: z.string(),
      treeSha: z.string(),
    }),
  ]
);

const checkedRevisionSchema: z.ZodType<CheckedRevision> = z.looseObject({
  installed: skillSourceSchema,
  installation: z.string().optional(),
  result: z.discriminatedUnion("kind", [
    z.looseObject({
      kind: z.literal("available"),
      commitSha: z.string(),
      treeSha: z.string(),
    }),
    z.looseObject({ kind: z.literal("unavailable"), reason: z.string() }),
  ]),
});

const interruptionSchema: z.ZodType<SavedInterruption> = z
  .object({
    reason: z.enum([
      "network",
      "failed",
      "connection",
      "github",
      "reserve",
      "oversized",
    ]),
    retryAt: z.number(),
    manual: z.boolean(),
    checked: z.int().nonnegative(),
    total: z.int(),
    progress: z.array(skillProgressSchema).catch([]),
    scheduledProgress: z.array(skillProgressSchema).optional().catch([]),
  })
  .refine(({ checked, total }) => checked <= total);

// Only the time and the revisions have to be intact.
const updateHistorySchema = z.object({
  lastCheckedAt: z.number(),
  finishedAt: z.number().optional().catch(undefined),
  newest: z.array(checkedSkillSchema).optional().catch(undefined),
  retry: z.boolean().optional().catch(undefined),
  cooldownUntil: z.number().optional().catch(undefined),
  interruption: interruptionSchema.optional().catch(undefined),
  revisions: z.array(z.tuple([z.string(), checkedRevisionSchema])),
});

type UpdateHistoryJson = z.infer<typeof updateHistorySchema>;

// Older histories only say so through the cooldown it left.
function readFinishedAt(saved: UpdateHistoryJson, cooldownUntil?: number) {
  if (saved.finishedAt !== undefined) {
    return saved.finishedAt;
  }

  const unfinished = saved.retry === true || cooldownUntil === undefined;

  return unfinished ? undefined : saved.lastCheckedAt;
}

/** Falls back to a fresh check if the saved history is unreadable. */
export function openUpdateHistoryFile(path: string) {
  return {
    async read() {
      try {
        const saved = await readJsonFile<UpdateHistoryJson | undefined>(
          path,
          updateHistorySchema,
          undefined
        );

        if (saved) {
          const { lastCheckedAt: at, newest, interruption } = saved;
          // Keep revisions from older histories or a damaged deadline.
          const cooldownUntil =
            saved.cooldownUntil === cooldownAfter(at)
              ? saved.cooldownUntil
              : undefined;
          const finishedAt = readFinishedAt(saved, cooldownUntil);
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
