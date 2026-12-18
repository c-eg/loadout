import type {
  CompletedUpdateCheck,
  LibrarySkill,
  SkillSource,
  SkillUpdateRequest,
  UpdateCheckResult,
  UpdateCheckState,
  UpdateSettings,
} from "../api";
import {
  GitHubRateLimitError,
  GitHubReserveError,
  type GitHubAllowance,
} from "./github-allowance-file";
import { downloadSkill } from "../sources/download-skill";
import {
  SourceNetworkError,
  SourceUnavailableError,
  type SourceAdapter,
} from "../sources/source-adapter";
import type {
  LibraryManifestFile,
  ManagedSkill,
} from "./library-manifest-file";
import { isSameSkillSource } from "./library-status";
import type {
  LastCheck,
  SkillProgress,
  UpdateHistoryFile,
} from "./update-history-file";

function sameRevision(a: SkillSource, b: SkillSource) {
  return (
    isSameSkillSource(a, b) &&
    a.branch === b.branch &&
    a.commitSha === b.commitSha &&
    a.treeSha === b.treeSha
  );
}

const retryDelayMs = 15 * 60_000;
export const checkCooldownMs = 60_000;
const intervalMs = { "6h": 6 * 3_600_000, daily: 24 * 3_600_000 };

type CheckTrigger = "manual" | "scheduled";
type AutoApply = (
  requests: SkillUpdateRequest[],
  verify: ReturnType<SourceAdapter["createUpdateCheck"]>
) => Promise<{
  applied: number;
  failures: Map<string, string>;
}>;
type CheckRun = { trigger: CheckTrigger; result: CompletedUpdateCheck };
type CheckState =
  | { kind: "idle" }
  | {
      kind: "running";
      hasManualCaller: boolean;
      result: Promise<CheckRun | undefined>;
    };

function checkIsDue(
  frequency: UpdateSettings["frequency"],
  lastCheck: LastCheck | undefined,
  now: number
) {
  if (frequency === "manual") return false;
  if (!lastCheck) return true;
  const interval =
    lastCheck.outcome === "retry" ? retryDelayMs : intervalMs[frequency];
  return now - lastCheck.at >= interval;
}

// Keep the timestamp and its results together so a fresh launch can show
// pending updates offline. Only the adapter can supply an external URL.
export async function createLibraryUpdates(
  manualAdapter: SourceAdapter,
  checkAdapter: SourceAdapter,
  allowance: GitHubAllowance,
  manifest: LibraryManifestFile,
  history: UpdateHistoryFile,
  getSettings: () => Promise<UpdateSettings>,
  now: () => number
) {
  const saved = await history.read();
  let lastCheck = saved.lastCheck;
  const checked = saved.checked;
  let state: CheckState = { kind: "idle" };

  function resultFor({ name, source }: ManagedSkill) {
    const entry = checked.get(name);
    if (entry && sameRevision(entry.installed, source)) {
      return entry.result;
    }
  }

  function markUnavailable(skill: ManagedSkill, error: SourceUnavailableError) {
    checked.set(skill.name, {
      installed: skill.source,
      result: { kind: "unavailable", reason: error.message },
    });
  }

  function requireUpdate(skill: ManagedSkill, commitSha: string) {
    const update = resultFor(skill);
    if (update?.kind !== "available" || update.commitSha !== commitSha) {
      throw new Error(`Check for updates again before updating ${skill.name}.`);
    }
    return update;
  }

  function reconcile(skills: ManagedSkill[]) {
    const progress = new Map<string, SkillProgress>();
    const byName = new Map(
      lastCheck?.progress?.map((entry) => [entry.name, entry])
    );
    for (const skill of skills) {
      const previous = byName.get(skill.name);
      if (!previous) continue;
      // A manual Update can install the exact pending revision during a wait.
      // It completes this Skill without counting as an automatic update.
      if (
        (previous.kind === "available" || previous.kind === "pending") &&
        sameRevision(
          {
            ...previous.source,
            commitSha: previous.commitSha,
            treeSha: previous.treeSha,
          },
          skill.source
        )
      ) {
        progress.set(skill.name, {
          name: skill.name,
          source: skill.source,
          kind: "unchanged",
        });
        continue;
      }
      if (!sameRevision(previous.source, skill.source)) continue;
      const kind = resultFor(skill)?.kind ?? "unchanged";
      if (
        previous.kind === kind ||
        (previous.kind === "pending" && kind === "available") ||
        (previous.kind === "applied" && kind === "unchanged")
      )
        progress.set(skill.name, previous);
    }
    return progress;
  }

  function outcomes(
    skills: ManagedSkill[],
    progress: Map<string, SkillProgress>
  ) {
    let available = 0;
    let applied = 0;
    let unavailable = 0;
    const attempts = skills.map((skill) => {
      const { name, source } = skill;
      const entry = progress.get(name);
      const result = resultFor(skill);
      if (entry?.kind === "available" || entry?.kind === "pending") available++;
      if (entry?.kind === "applied") applied++;
      if (entry?.kind === "unavailable") unavailable++;
      return {
        name,
        source,
        unavailableReason:
          entry && result?.kind === "unavailable" ? result.reason : undefined,
      };
    });
    return {
      checked: progress.size - unavailable,
      total: skills.length,
      available,
      unavailable,
      applied,
      skills: attempts,
    };
  }

  async function runCheck(
    trigger: CheckTrigger,
    autoApply: AutoApply
  ): Promise<CheckRun | undefined> {
    if ((await eligibility()).kind === "waiting") return;
    const { frequency, autoApplyUpdates } = await getSettings();
    const due =
      trigger === "scheduled" && checkIsDue(frequency, lastCheck, now());
    // A click while reading preferences still counts when the timer isn't due.
    const requestedManually = state.kind === "running" && state.hasManualCaller;
    if (!due && !requestedManually) return;
    const check = checkAdapter.createUpdateCheck();
    const skills = (await manifest.read()).listSkills();
    if (!skills.length) return;
    // A removal or manual update can evict a cached result during the next
    // lookup. Keep this run's attempts independent of that cache.
    const failures = new Map<string, string>();
    let completed = false;
    const progress =
      due && lastCheck?.interruption?.manual
        ? new Map<string, SkillProgress>()
        : reconcile(skills);
    for (const skill of skills) {
      if (!progress.has(skill.name)) continue;
      const result = resultFor(skill);
      if (result?.kind === "unavailable")
        failures.set(skill.name, result.reason);
    }
    const outstanding = skills.filter((skill) => !progress.has(skill.name));
    let interruption: LastCheck["interruption"];
    const branches = new Set(
      outstanding.map(({ source }) => `${source.repository}/${source.branch}`)
    );
    try {
      await allowance.preflight(branches.size);
      for (const skill of outstanding) {
        try {
          const result = await check(skill.source);
          if (result) {
            checked.set(skill.name, { installed: skill.source, result });
          } else checked.delete(skill.name);
          const { name, source } = skill;
          progress.set(
            name,
            result
              ? {
                  name,
                  source,
                  kind: autoApplyUpdates ? "pending" : "available",
                  commitSha: result.commitSha,
                  treeSha: result.treeSha,
                }
              : { name, source, kind: "unchanged" }
          );
        } catch (error) {
          if (!(error instanceof SourceUnavailableError)) throw error;
          markUnavailable(skill, error);
          failures.set(skill.name, error.message);
          progress.set(skill.name, {
            name: skill.name,
            source: skill.source,
            kind: "unavailable",
          });
        }
      }
      // Commit one automatic update at a time so a later interruption can't
      // discard a window's work. Share verification across sibling folders.
      const verify = checkAdapter.createUpdateCheck();
      if (autoApplyUpdates)
        for (const skill of skills) {
          const { name, source } = skill;
          const update = resultFor(skill);
          if (
            progress.get(name)?.kind !== "pending" ||
            update?.kind !== "available"
          )
            continue;
          const { commitSha, treeSha } = update;
          const automatic = await autoApply(
            [{ skillName: name, commitSha }],
            verify
          );
          const failure = automatic.failures.get(name);
          if (failure) {
            failures.set(name, failure);
            progress.set(name, { name, source, kind: "unavailable" });
          } else if (automatic.applied) {
            progress.set(name, {
              name,
              source: { ...source, commitSha, treeSha },
              kind: "applied",
            });
          } else break;
        }
      const { applied, available } = outcomes(skills, progress);
      const result: CompletedUpdateCheck = {
        kind: "completed",
        applied,
        checked: skills.length - failures.size,
        available,
        unavailable: failures.size,
        skills: skills.map(({ name, source }) => ({
          name,
          source,
          unavailableReason: failures.get(name),
        })),
      };
      completed = result.checked > 0;
      return { trigger: due ? "scheduled" : "manual", result };
    } catch (error) {
      if (
        error instanceof SourceNetworkError ||
        error instanceof GitHubReserveError ||
        error instanceof GitHubRateLimitError
      ) {
        interruption = {
          reason:
            error instanceof GitHubReserveError
              ? await allowance.defer(error, branches.size)
              : error instanceof GitHubRateLimitError
                ? "github"
                : "network",
          retryAt:
            error instanceof SourceNetworkError
              ? now() + 10_000
              : error.retryAt,
          checked: progress.size - failures.size,
          total: skills.length,
          manual: state.kind === "running" && state.hasManualCaller,
        };
      }
      throw error;
    } finally {
      const at = now();
      if (completed) {
        await allowance.checkSucceeded();
        lastCheck = {
          at,
          outcome: "completed",
          cooldownUntil: at + checkCooldownMs,
        };
      } else {
        // A manual failure leaves an existing schedule intact. Without a
        // previous check, start the normal interval instead of retrying on focus.
        const schedule = due
          ? { at, outcome: "retry" as const }
          : (lastCheck ?? { at, outcome: "completed" as const });
        lastCheck = {
          ...schedule,
          interruption,
          progress: interruption ? [...progress.values()] : undefined,
        };
      }
      await history.save(lastCheck, checked);
    }
  }

  async function eligibility(): Promise<UpdateCheckState> {
    const {
      retryAt: limitedUntil,
      reserveUntil,
      anonymous,
    } = await allowance.current();
    const retryAt = Math.max(limitedUntil ?? 0, reserveUntil ?? 0);
    const savedFailure = lastCheck?.interruption;
    let interruption;
    if (savedFailure) {
      const skills = (await manifest.read()).listSkills();
      interruption = {
        ...savedFailure,
        ...outcomes(skills, reconcile(skills)),
      };
    }
    const cooldown =
      lastCheck?.outcome === "completed" ? lastCheck.cooldownUntil : undefined;
    const time = now();
    if (
      retryAt >
      Math.max(
        time,
        cooldown ?? 0,
        interruption?.reason === "network" ? interruption.retryAt : 0
      )
    )
      return {
        kind: "waiting",
        reason: retryAt === limitedUntil ? "github" : "reserve",
        retryAt,
        anonymous,
        interruption,
      };
    if (
      interruption?.reason === "network" &&
      interruption.retryAt > time &&
      (cooldown === undefined || interruption.retryAt > cooldown)
    )
      return {
        kind: "waiting",
        reason: interruption.reason,
        retryAt: interruption.retryAt,
        interruption,
      };
    if (cooldown !== undefined && cooldown > time)
      return {
        kind: "waiting",
        reason: "cooldown",
        retryAt: cooldown,
        interruption,
      };
    return { kind: "idle", interruption };
  }

  return {
    async getCheckState(): Promise<UpdateCheckState> {
      const current = await eligibility();
      if (current.kind === "waiting") return current;
      if (state.kind === "running")
        return { kind: "running", interruption: current.interruption };
      return current;
    },
    async check(
      trigger: CheckTrigger,
      autoApply: AutoApply
    ): Promise<UpdateCheckResult> {
      if (state.kind === "idle") {
        state = {
          kind: "running",
          hasManualCaller: trigger === "manual",
          result: runCheck(trigger, autoApply).finally(() => {
            state = { kind: "idle" };
          }),
        };
      } else if (trigger === "manual") {
        state.hasManualCaller = true;
      }
      const run = await state.result;
      if (!run || (trigger === "scheduled" && run.trigger !== "scheduled"))
        return { kind: "skipped" };
      return run.result;
    },
    summary(skill: ManagedSkill): LibrarySkill["update"] {
      const result = resultFor(skill);
      if (result?.kind !== "available") return result;
      const { kind, commitSha } = result;
      const compareUrl = manualAdapter.compareUrl?.(skill.source, commitSha);
      return { kind, commitSha, compareUrl };
    },
    requireUpdate,
    forget(name: string) {
      checked.delete(name);
    },
    async download(
      requests: SkillUpdateRequest[],
      mode: "manual" | ReturnType<SourceAdapter["createUpdateCheck"]>
    ) {
      const installed = await manifest.read();
      const adapter = mode === "manual" ? manualAdapter : checkAdapter;
      const check = mode === "manual" ? adapter.createUpdateCheck() : mode;
      const seen = new Set<string>();
      const downloads = [];
      const failures = new Map<string, string>();
      for (const request of requests) {
        const { skillName, commitSha } = request;
        const skill = installed.findSkill(skillName);
        if (!skill || seen.has(skillName))
          throw new Error(`Invalid update for ${skillName}.`);
        seen.add(skillName);
        const update = requireUpdate(skill, commitSha);
        try {
          // The old commit can remain downloadable after its folder disappears.
          // Verify the tracked location, then fetch exactly the reviewed tree.
          await check(skill.source);
          const source = {
            ...skill.source,
            commitSha,
            treeSha: update.treeSha,
          };
          const download = await downloadSkill(adapter, source);
          if (download.name !== skillName)
            throw new SourceUnavailableError(
              `The Source now declares ${download.name} instead of ${skillName}. Check its location.`
            );
          downloads.push({ ...download, request, source });
        } catch (error) {
          if (
            error instanceof SourceUnavailableError &&
            resultFor(skill) === update
          ) {
            markUnavailable(skill, error);
            if (mode !== "manual") {
              failures.set(skillName, error.message);
              continue;
            }
            if (lastCheck) await history.save(lastCheck, checked);
          }
          throw error;
        }
      }
      return { downloads, failures };
    },
  };
}
