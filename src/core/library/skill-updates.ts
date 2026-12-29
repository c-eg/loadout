import { messageOf } from "../../shared/error-message";
import {
  UpdateCheckError,
  type LibrarySkill,
  type SkillUpdateRequest,
  type UpdateCheckProgress,
  type UpdateCheckResult,
  type UpdateCheckState,
  type UpdateProgress,
} from "../api";
import type {
  SourceAdapter,
  SourceUnavailableError,
} from "../sources/source-adapter";
import {
  createCheckRunner,
  type CheckRun,
  type CheckServices,
  type CheckTrigger,
} from "./check-run";
import type { AutoApply } from "./check-skills";
import { downloadUpdates, type SkillUpdateDownload } from "./download-update";
import type { ManagedSkill } from "./library-manifest-file";
import { isSameInstall, outcomes } from "./update-progress";
import { createUpdateResults } from "./update-results";
import { findWait } from "./update-timing";

type CheckState =
  | { kind: "idle" }
  | {
      kind: "running";
      hasManualCaller: boolean;
      run: Promise<CheckRun>;
    };

// Keep the timestamp and its results together so a fresh launch can show
// pending updates offline. Only the adapter can supply an external URL.
export async function createLibraryUpdates(services: CheckServices) {
  const { allowance, readManifest, history, now } = services;
  const saved = await history.read();
  const memory = { lastCheck: saved.lastCheck };
  const results = createUpdateResults(saved.checked);
  const { resultFor, requireUpdate, reconcile } = results;
  let state: CheckState = { kind: "idle" };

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
    if (memory.lastCheck) {
      await history.save(memory.lastCheck, results.checked).catch(() => {});
    }
  }

  async function eligibility(): Promise<UpdateCheckProgress> {
    const budget = await allowance.current();
    const savedFailure = memory.lastCheck?.interruption;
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

    return findWait(budget, memory.lastCheck, interruption, now());
  }

  const runCheck = createCheckRunner({
    ...services,
    results,
    memory,
    isWaiting: async () => (await eligibility()).kind === "waiting",
    hasManualCaller: () => state.kind === "running" && state.hasManualCaller,
  });

  async function getCheckState(): Promise<UpdateCheckState> {
    const current = await eligibility();
    const finishedAt = memory.lastCheck?.finishedAt;
    const progress: UpdateCheckProgress =
      current.kind !== "waiting" && state.kind === "running"
        ? { kind: "running", interruption: current.interruption }
        : current;

    return {
      ...progress,
      ...(finishedAt !== undefined && { lastCheckedAt: finishedAt }),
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
        (memory.lastCheck?.newest ?? []).map((found) => [found.name, found])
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
      return downloadUpdates({
        requests,
        mode,
        adapter,
        onProgress,
        installed: await readManifest(),
        results,
        reject,
      });
    },
  };
}

export type LibraryUpdates = Awaited<ReturnType<typeof createLibraryUpdates>>;
