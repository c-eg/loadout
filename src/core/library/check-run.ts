import type {
  CompletedUpdateCheck,
  SkippedUpdateCheck,
  UpdateSettings,
} from "../api";
import { GitHubConnectionError } from "../sources/connected-account";
import {
  SourceNetworkError,
  type SourceAdapter,
} from "../sources/source-adapter";
import { checkSkills, type AutoApply } from "./check-skills";
import {
  GitHubRateLimitError,
  GitHubReserveError,
  type GitHubAllowance,
} from "../sources/github-allowance";
import type { LibraryManifest, ManagedSkill } from "./library-manifest-file";
import type {
  CheckedSkill,
  LastCheck,
  SkillProgress,
  UpdateHistoryFile,
} from "./update-history-file";
import {
  newestRevisions,
  outcomes,
  reachedAny,
  type CheckProgress,
} from "./update-progress";
import type { UpdateResults } from "./update-results";
import { afterCompleted, afterUnfinished, checkIsDue } from "./update-timing";

export type CheckTrigger = "manual" | "scheduled";
export type CheckRun =
  | { kind: "ran"; trigger: CheckTrigger; result: CompletedUpdateCheck }
  | Pick<SkippedUpdateCheck, "kind" | "reason">;

export interface CheckServices {
  allowance: GitHubAllowance;
  readManifest: () => Promise<LibraryManifest>;
  history: UpdateHistoryFile;
  getSettings: () => Promise<UpdateSettings>;
  now: () => number;
  isQuitting: () => boolean;
}

interface CheckRunnerOptions extends CheckServices {
  results: UpdateResults;
  // How the last check went. Each run replaces it.
  memory: { lastCheck: LastCheck | undefined };
  isWaiting: () => Promise<boolean>;
  hasManualCaller: () => boolean;
}

function skip(reason: SkippedUpdateCheck["reason"]): CheckRun {
  return { kind: "skipped", reason };
}

function countBranches(skills: ManagedSkill[]) {
  return new Set(
    skills.map(({ source }) => `${source.repository}/${source.branch}`)
  ).size;
}

export function createCheckRunner({
  allowance,
  readManifest,
  history,
  getSettings,
  now,
  isQuitting,
  results,
  memory,
  isWaiting,
  hasManualCaller,
}: CheckRunnerOptions) {
  // An earlier account may have lacked access to a private Source. Keep
  // successful results and revisit access failures only on an actual check.
  function carryOver(
    skills: ManagedSkill[],
    entries: SkillProgress[] | undefined,
    account: string
  ) {
    const progress = results.reconcile(skills, entries);

    for (const [name, entry] of progress) {
      if (entry.kind === "unavailable" && entry.account !== account) {
        progress.delete(name);
      }
    }

    return progress;
  }

  function reasonFor(error: unknown, branches: number) {
    if (error instanceof GitHubReserveError) {
      return allowance.defer(error, branches);
    }

    if (error instanceof GitHubRateLimitError) {
      return "github";
    }

    if (error instanceof SourceNetworkError) {
      return "network";
    }

    return error instanceof GitHubConnectionError ? "connection" : "failed";
  }

  // Undefined if there is nothing for a retry to carry on with.
  function interruptionBy({
    error,
    branches,
    skills,
    progress,
    pendingManual,
  }: {
    error: unknown;
    branches: number;
    skills: ManagedSkill[];
    progress: CheckProgress;
    // A manual check whose progress this scheduled one must not lose.
    pendingManual: LastCheck["interruption"];
  }): LastCheck["interruption"] {
    // Other failures (for example HTTP 503) don't impose a new delay,
    // but must not erase a previous batch or a committed automatic update.
    const reason = reasonFor(error, branches);
    const recoverable = pendingManual
      ? new Map([
          ...results.reconcile(skills, pendingManual.progress),
          ...progress,
        ])
      : progress;

    if (reason === "failed" && !recoverable.size) {
      return undefined;
    }

    return {
      reason,
      retryAt:
        error instanceof GitHubReserveError ||
        error instanceof GitHubRateLimitError
          ? error.retryAt
          : now() + (reason === "network" ? 10_000 : 0),
      checked: outcomes(skills, recoverable).checked,
      progress: [...recoverable.values()],
      scheduledProgress: pendingManual
        ? [...progress.values()]
        : memory.lastCheck?.interruption?.scheduledProgress,
      total: skills.length,
      manual: !!pendingManual || hasManualCaller(),
    };
  }

  return async function runCheck(
    trigger: CheckTrigger,
    autoApply: AutoApply,
    adapter: SourceAdapter
  ): Promise<CheckRun> {
    const account = await adapter.account();

    if (await isWaiting()) {
      return skip("waiting");
    }

    const { frequency, autoApplyUpdates } = await getSettings();
    const due =
      trigger === "scheduled" && checkIsDue(frequency, memory.lastCheck, now());

    // A click while reading preferences still counts when the timer isn't due.
    if (!due && !hasManualCaller()) {
      return skip("not-due");
    }

    const skills = (await readManifest()).listSkills();

    if (!skills.length) {
      return skip("no-skills");
    }

    // An independently due schedule must not start a pending manual download.
    // Keep its own coverage so a failed schedule can't erase manual progress.
    const previous = memory.lastCheck?.interruption;
    const pendingManual = due && previous?.manual ? previous : undefined;
    const progress = carryOver(
      skills,
      pendingManual ? pendingManual.scheduledProgress : previous?.progress,
      account
    );
    const budget = await allowance.current();
    const branches = countBranches(
      skills.filter(({ name }) => !progress.has(name))
    );

    let newest: CheckedSkill[] | undefined;
    let interruption: LastCheck["interruption"];

    try {
      allowance.preflight(budget, branches);
      const finished = await checkSkills({
        skills,
        progress,
        results,
        adapter,
        autoApplyUpdates,
        autoApply,
        account,
        isQuitting,
      });

      if (!finished) {
        return skip("closing");
      }

      const result: CompletedUpdateCheck = {
        kind: "completed",
        ...outcomes(skills, progress),
      };

      if (reachedAny(result)) {
        newest = newestRevisions(progress);
      }

      return { kind: "ran", trigger: due ? "scheduled" : "manual", result };
    } catch (error) {
      interruption = interruptionBy({
        error,
        branches,
        skills,
        progress,
        pendingManual,
      });
      throw error;
    } finally {
      // Exit leaves the previous schedule intact. Already placed Skills are
      // in the manifest, so a due check can finish the rest on relaunch.
      if (!isQuitting()) {
        const at = now();

        if (newest) {
          await allowance.checkSucceeded();
          memory.lastCheck = afterCompleted(at, newest);
        } else {
          memory.lastCheck = afterUnfinished(
            at,
            due,
            memory.lastCheck,
            interruption
          );
        }

        await history.save(memory.lastCheck, results.checked);
      }
    }
  };
}
