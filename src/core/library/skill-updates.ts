import { messageOf } from "../../shared/error-message";
import {
  UpdateCheckError,
  type CompletedUpdateCheck,
  type LibrarySkill,
  type SkillUpdateRequest,
  type SkippedUpdateCheck,
  type UpdateCheckProgress,
  type UpdateCheckResult,
  type UpdateCheckState,
  type UpdateProgress,
  type UpdateSettings,
} from "../api";
import {
  GitHubRateLimitError,
  GitHubReserveError,
  type GitHubAllowance,
} from "../sources/github-allowance";
import { GitHubConnectionError } from "../sources/github-session";
import {
  SourceNetworkError,
  SourceUnavailableError,
  type SourceAdapter,
} from "../sources/source-adapter";
import { checkSkills, type AutoApply } from "./check-skills";
import { downloadUpdate, type SkillUpdateDownload } from "./download-update";
import type { LibraryManifest, ManagedSkill } from "./library-manifest-file";
import type {
  CheckedSkill,
  LastCheck,
  UpdateHistoryFile,
} from "./update-history-file";
import {
  isSameInstall,
  newestRevisions,
  outcomes,
  reachedAny,
  type CheckProgress,
} from "./update-progress";
import { createUpdateResults } from "./update-results";
import {
  afterCompleted,
  afterUnfinished,
  checkIsDue,
  findWait,
} from "./update-timing";

type CheckTrigger = "manual" | "scheduled";
type CheckRun =
  | { kind: "ran"; trigger: CheckTrigger; result: CompletedUpdateCheck }
  | Pick<SkippedUpdateCheck, "kind" | "reason">;
type CheckState =
  | { kind: "idle" }
  | {
      kind: "running";
      hasManualCaller: boolean;
      run: Promise<CheckRun>;
    };

function skip(reason: SkippedUpdateCheck["reason"]): CheckRun {
  return { kind: "skipped", reason };
}

function countBranches(skills: ManagedSkill[]) {
  return new Set(
    skills.map(({ source }) => `${source.repository}/${source.branch}`)
  ).size;
}

// Keep the timestamp and its results together so a fresh launch can show
// pending updates offline. Only the adapter can supply an external URL.
export async function createLibraryUpdates({
  allowance,
  readManifest,
  history,
  getSettings,
  now,
  isQuitting,
}: {
  allowance: GitHubAllowance;
  readManifest: () => Promise<LibraryManifest>;
  history: UpdateHistoryFile;
  getSettings: () => Promise<UpdateSettings>;
  now: () => number;
  isQuitting: () => boolean;
}) {
  const saved = await history.read();
  let { lastCheck } = saved;
  const results = createUpdateResults(saved.checked);
  const { resultFor, requireUpdate, reconcile } = results;
  let state: CheckState = { kind: "idle" };

  function hasManualCaller() {
    return state.kind === "running" && state.hasManualCaller;
  }

  // Nobody can use the update, so say why in place of it. Another check may
  // have found a newer one meanwhile.
  async function reject(
    skill: ManagedSkill,
    commitSha: string,
    error: SourceUnavailableError
  ) {
    const update = resultFor(skill);

    if (update?.kind !== "available" || update.commitSha !== commitSha) {
      return;
    }

    results.markUnavailable(skill, error);

    // The reason matters more than remembering it.
    if (lastCheck) {
      await history.save(lastCheck, results.checked).catch(() => {});
    }
  }

  async function eligibility(): Promise<UpdateCheckProgress> {
    const budget = await allowance.current();
    const savedFailure = lastCheck?.interruption;
    let interruption;

    if (savedFailure) {
      const { reason, retryAt, manual, progress } = savedFailure;
      const skills = (await readManifest()).listSkills();
      interruption = {
        reason,
        retryAt,
        manual,
        total: skills.length,
        ...outcomes(skills, reconcile(skills, progress)),
      };
    }

    return findWait(budget, lastCheck, interruption, now());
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
      ? new Map([...reconcile(skills, pendingManual.progress), ...progress])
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
        : lastCheck?.interruption?.scheduledProgress,
      total: skills.length,
      manual: !!pendingManual || hasManualCaller(),
    };
  }

  async function runCheck(
    trigger: CheckTrigger,
    autoApply: AutoApply,
    adapter: SourceAdapter
  ): Promise<CheckRun> {
    const account = await adapter.account();

    if ((await eligibility()).kind === "waiting") {
      return skip("waiting");
    }

    const { frequency, autoApplyUpdates } = await getSettings();
    const due =
      trigger === "scheduled" && checkIsDue(frequency, lastCheck, now());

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
    const previous = lastCheck?.interruption;
    const pendingManual = due && previous?.manual ? previous : undefined;
    const progress = reconcile(
      skills,
      pendingManual ? pendingManual.scheduledProgress : previous?.progress
    );
    // An earlier account may have lacked access to a private Source. Keep
    // successful results and revisit access failures only on an actual check.
    const budget = await allowance.current();

    for (const [name, entry] of progress) {
      if (entry.kind === "unavailable" && entry.account !== account) {
        progress.delete(name);
      }
    }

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
          lastCheck = afterCompleted(at, newest);
        } else {
          lastCheck = afterUnfinished(at, due, lastCheck, interruption);
        }

        await history.save(lastCheck, results.checked);
      }
    }
  }

  async function getCheckState(): Promise<UpdateCheckState> {
    const current = await eligibility();
    const progress: UpdateCheckProgress =
      current.kind !== "waiting" && state.kind === "running"
        ? { kind: "running", interruption: current.interruption }
        : current;

    return {
      ...progress,
      ...(lastCheck?.finishedAt !== undefined && {
        lastCheckedAt: lastCheck.finishedAt,
      }),
    };
  }

  // What happened to a check matters more than where that leaves the next one.
  function stateAfterCheck() {
    return getCheckState().catch(() => undefined);
  }

  async function startCheck(
    trigger: CheckTrigger,
    autoApply: AutoApply
  ): Promise<CheckRun> {
    try {
      return await allowance.runSourceOperation("check", (adapter) =>
        runCheck(trigger, autoApply, adapter).finally(() => {
          // A click during the save must not join an already skipped check.
          state = { kind: "idle" };
        })
      );
    } catch (error) {
      throw new UpdateCheckError(
        messageOf(error),
        await stateAfterCheck(),
        error
      );
    }
  }

  return {
    requireUpdate,
    reject,
    forget(name: string) {
      results.checked.delete(name);
    },
    getCheckState,

    // A Skill added since the last check, or one it couldn't reach, isn't covered.
    isUpToDate(skills: ManagedSkill[]) {
      const newest = new Map(
        (lastCheck?.newest ?? []).map((found) => [found.name, found])
      );

      return (
        skills.length > 0 &&
        skills.every((skill) => {
          const found = newest.get(skill.name);

          return !!found && isSameInstall(found, skill);
        })
      );
    },

    summary(skill: ManagedSkill): LibrarySkill["update"] {
      const result = resultFor(skill);

      if (!result) {
        return undefined;
      }

      if (result.kind === "unavailable") {
        const ssoUrl = results.ssoUrlOf(result);

        return { ...result, ...(ssoUrl && { ssoUrl }) };
      }

      const { kind, commitSha } = result;
      const compareUrl = allowance.compareUrl?.(skill.source, commitSha);

      return { kind, commitSha, compareUrl };
    },

    async check(
      trigger: CheckTrigger,
      autoApply: AutoApply
    ): Promise<UpdateCheckResult> {
      if (state.kind === "idle") {
        state = {
          kind: "running",
          hasManualCaller: trigger === "manual",
          run: startCheck(trigger, autoApply),
        };
      } else if (trigger === "manual") {
        state.hasManualCaller = true;
      }

      const run = await state.run;

      if (run.kind === "skipped") {
        return { ...run, state: await stateAfterCheck() };
      }

      if (trigger === "scheduled" && run.trigger === "manual") {
        return {
          kind: "skipped",
          reason: "joined",
          state: await stateAfterCheck(),
        };
      }

      return run.result;
    },

    async download(
      requests: SkillUpdateRequest[],
      mode: "manual" | "automatic",
      adapter: SourceAdapter,
      onProgress?: (progress: UpdateProgress) => void
    ): Promise<SkillUpdateDownload[]> {
      const installed = await readManifest();
      const check = mode === "manual" ? adapter.createUpdateCheck() : undefined;
      const seen = new Set<string>();
      const downloads: SkillUpdateDownload[] = [];

      for (const [skillIndex, request] of requests.entries()) {
        const { skillName, commitSha } = request;
        const skill = installed.findSkill(skillName);

        if (!skill || seen.has(skillName)) {
          throw new Error(`Invalid update for ${skillName}.`);
        }

        seen.add(skillName);
        const update = requireUpdate(skill, commitSha);
        let downloadedFiles = 0;

        function report(totalFiles?: number) {
          return onProgress?.({
            kind: "downloading",
            skillIndex,
            downloadedFiles,
            totalFiles,
          });
        }

        report();

        try {
          downloads.push(
            await downloadUpdate({
              request,
              skill,
              treeSha: update.treeSha,
              adapter,
              check,
              onFileDownloaded(totalFiles) {
                downloadedFiles++;
                report(totalFiles);
              },
            })
          );
        } catch (error) {
          // Unless another check has answered since.
          if (
            mode === "manual" &&
            error instanceof SourceUnavailableError &&
            resultFor(skill) === update
          ) {
            await reject(skill, commitSha, error);
          }

          throw error;
        }
      }

      return downloads;
    },
  };
}

export type LibraryUpdates = Awaited<ReturnType<typeof createLibraryUpdates>>;
