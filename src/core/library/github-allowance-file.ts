import { z } from "zod";
import type {
  Allowances,
  SavedGitHubAllowances,
} from "../sources/github-allowance";
import {
  count,
  lastDate,
  maxBackoff,
} from "../sources/github-limit-rules";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";
import { isLogin } from "./github-connection-file";

const savedCount = z.number().optional().catch(undefined);
const savedAllowances = z.array(
  z.tuple([
    z.unknown(),
    z
      .object({
        limit: savedCount,
        remaining: savedCount,
        resetAt: savedCount,
        estimateUntil: savedCount,
        retryAt: savedCount,
        deferred: z.boolean().optional().catch(undefined),
        backoffMs: savedCount,
      })
      .catch({}),
  ])
);

export function openGitHubAllowanceFile(path: string): SavedGitHubAllowances {
  return {
    async read() {
      const entries: Allowances = new Map();
      await readJsonFile(path, savedAllowances, [])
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
      return entries;
    },
    save: (entries) =>
      writeJsonFileAtomically(path, [...entries], {
        retryDelaysMs: [20, 50, 100],
      }),
  };
}
