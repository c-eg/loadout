import type {
  CompletedUpdateCheck,
  LibrarySkill,
  SkillSource,
  SkillUpdateRequest,
  UpdateCheckResult,
  UpdateCheckProgress,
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
import type { LibraryManifest, ManagedSkill } from "./library-manifest-file";
import { sameRevision } from "../../shared/source-location";
import type {
  CheckedSkill,
  LastCheck,
  SkillProgress,
  UpdateHistoryFile,
} from "./update-history-file";

const retryDelayMs = 15 * 60_000;
export const checkCooldownMs = 60_000;
const intervalMs = { "6h": 6 * 3_600_000, daily: 24 * 3_600_000 };

type CheckTrigger = "manual" | "scheduled";
type AutoApply = (
  requests: SkillUpdateRequest[],
  mode: "automatic",
  adapter: SourceAdapter
) => Promise<number>;
type SkillUpdateDownload = Awaited<ReturnType<typeof downloadSkill>> & {
  request: SkillUpdateRequest;
  source: SkillSource;
};
type CheckRun = { trigger: CheckTrigger; result: CompletedUpdateCheck };
type CheckState =
  | { kind: "idle" }
  | {
      kind: "running";
      hasManualCaller: boolean;
      result: Promise<CheckRun | undefined>;
    };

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
    if (entry?.kind === "available" || entry?.kind === "pending") available++;
    if (entry?.kind === "applied") applied++;
    if (entry?.kind === "unavailable") unavailable++;
    return {
      name,
      source,
      ...(entry?.kind === "available" && {
        availableCommitSha: entry.commitSha,
      }),
      unavailableReason:
        entry?.kind === "unavailable" ? entry.reason : undefined,
    };
  });
  return {
    checked: progress.size - unavailable,
    available,
    unavailable,
    applied,
    skills: attempts,
  };
}

// A Skill that was removed and added again is another one, even at the same
// revision. Its Source may have changed before that.
function isSameInstall(
  known: Pick<CheckedSkill, "source" | "installation">,
  skill: ManagedSkill
) {
  return (
    known.installation === skill.installation &&
    sameRevision(known.source, skill.source)
  );
}

function newestRevisions(
  progress: ReadonlyMap<string, SkillProgress>
): CheckedSkill[] {
  return [...progress.values()].flatMap((entry) => {
    const { name, source, installation } = entry;
    if (entry.kind === "unavailable") return [];
    // An update nobody has applied yet is newer than what is installed.
    const { commitSha, treeSha } = "commitSha" in entry ? entry : source;
    return [{ name, installation, source: { ...source, commitSha, treeSha } }];
  });
}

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
  allowance: GitHubAllowance,
  readManifest: () => Promise<LibraryManifest>,
  history: UpdateHistoryFile,
  getSettings: () => Promise<UpdateSettings>,
  now: () => number,
  isQuitting: () => boolean
) {
  const saved = await history.read();
  let lastCheck = saved.lastCheck;
  const checked = saved.checked;
  let state: CheckState = { kind: "idle" };

  function resultFor(skill: ManagedSkill) {
    const entry = checked.get(skill.name);
    if (entry && isSameInstall({ ...entry, source: entry.installed }, skill)) {
      return entry.result;
    }
  }

  function markUnavailable(skill: ManagedSkill, error: SourceUnavailableError) {
    checked.set(skill.name, {
      installed: skill.source,
      installation: skill.installation,
      result: { kind: "unavailable", reason: error.message },
    });
  }

  // Nobody can use the update, so say why in place of it. Another check may
  // have found a newer one meanwhile.
  async function reject(
    skill: ManagedSkill,
    commitSha: string,
    error: SourceUnavailableError
  ) {
    const update = resultFor(skill);
    if (update?.kind !== "available" || update.commitSha !== commitSha) return;
    markUnavailable(skill, error);
    // The reason matters more than remembering it.
    if (lastCheck) await history.save(lastCheck, checked).catch(() => {});
  }

  function requireUpdate(skill: ManagedSkill, commitSha: string) {
    const update = resultFor(skill);
    if (update?.kind !== "available" || update.commitSha !== commitSha) {
      throw new Error(`Check for updates again before updating ${skill.name}.`);
    }
    return update;
  }

  function reconcile(skills: ManagedSkill[], entries: SkillProgress[] = []) {
    const progress = new Map<string, SkillProgress>();
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    for (const skill of skills) {
      const { name, source, installation } = skill;
      const previous = byName.get(name);
      if (!previous || previous.installation !== installation) continue;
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
          source
        )
      ) {
        progress.set(name, { name, source, installation, kind: "unchanged" });
        continue;
      }
      if (!sameRevision(previous.source, source)) continue;
      const kind = resultFor(skill)?.kind ?? "unchanged";
      if (
        previous.kind === kind ||
        (previous.kind === "pending" && kind === "available") ||
        (previous.kind === "applied" && kind === "unchanged")
      )
        progress.set(name, previous);
    }
    return progress;
  }

  async function runCheck(
    trigger: CheckTrigger,
    autoApply: AutoApply,
    checkAdapter: SourceAdapter
  ): Promise<CheckRun | undefined> {
    if ((await eligibility()).kind === "waiting") return;
    const { frequency, autoApplyUpdates } = await getSettings();
    const due =
      trigger === "scheduled" && checkIsDue(frequency, lastCheck, now());
    // A click while reading preferences still counts when the timer isn't due.
    const requestedManually = state.kind === "running" && state.hasManualCaller;
    if (!due && !requestedManually) return;
    const check = checkAdapter.createUpdateCheck();
    const skills = (await readManifest()).listSkills();
    if (!skills.length) return;
    let newest: CheckedSkill[] | undefined;
    const previous = lastCheck?.interruption;
    // An independently due schedule must not start a pending manual download.
    // Keep its own coverage so a failed schedule can't erase manual progress.
    const independent = due && previous?.manual;
    const progress = reconcile(
      skills,
      independent ? previous.scheduledProgress : previous?.progress
    );
    // An earlier account may have lacked access to a private Source. Keep
    // successful results and revisit access failures only on an actual check.
    const budget = await allowance.current();
    for (const [name, entry] of progress) {
      if (entry.kind === "unavailable" && entry.account !== budget.key)
        progress.delete(name);
    }
    const carried = new Set(progress.keys());
    const outstanding = skills.filter((skill) => !carried.has(skill.name));
    let interruption: LastCheck["interruption"];
    const branches = new Set(
      outstanding.map(({ source }) => `${source.repository}/${source.branch}`)
    );
    try {
      allowance.preflight(budget, branches.size);
      async function lookup(skill: ManagedSkill) {
        const { name, source, installation } = skill;
        const result = await check(source);
        if (result)
          checked.set(name, { installed: source, installation, result });
        else checked.delete(name);
        progress.set(
          name,
          result
            ? {
                ...result,
                name,
                source,
                installation,
                kind: autoApplyUpdates ? "pending" : "available",
              }
            : { name, source, installation, kind: "unchanged" }
        );
        return result;
      }
      function recordFailure(skill: ManagedSkill, error: unknown) {
        if (!(error instanceof SourceUnavailableError)) throw error;
        markUnavailable(skill, error);
        progress.set(skill.name, {
          name: skill.name,
          source: skill.source,
          installation: skill.installation,
          kind: "unavailable",
          reason: error.message,
          account: budget.key,
        });
      }
      for (const skill of outstanding) {
        if (isQuitting()) return;
        try {
          await lookup(skill);
        } catch (error) {
          recordFailure(skill, error);
        }
      }
      // Commit one automatic update at a time so a later interruption can't
      // discard a window's work. Revalidate pending revisions across retries.
      if (autoApplyUpdates) {
        for (const skill of skills) {
          if (isQuitting()) return;
          const { name, source, installation } = skill;
          const pending = progress.get(name);
          if (
            pending?.kind !== "pending" ||
            resultFor(skill)?.kind !== "available"
          )
            continue;
          try {
            const update = carried.has(name) ? await lookup(skill) : pending;
            if (!update) continue;
            const { commitSha, treeSha } = update;
            const applied = await autoApply(
              [{ skillName: name, commitSha }],
              "automatic",
              checkAdapter
            );
            if (!applied) break;
            progress.set(name, {
              name,
              source: { ...source, commitSha, treeSha },
              installation,
              kind: "applied",
            });
          } catch (error) {
            recordFailure(skill, error);
          }
        }
      }
      if (isQuitting()) return;
      // A finished run may still have queued downloads if Auto-apply was
      // switched off. Those revisions now need review. Interrupted runs
      // retain pending entries for automatic revalidation on retry.
      for (const entry of progress.values()) {
        if (entry.kind === "pending") entry.kind = "available";
      }
      const result: CompletedUpdateCheck = {
        kind: "completed",
        ...(carried.size > 0 && { resumed: true }),
        ...outcomes(skills, progress),
      };
      if (result.checked > 0) newest = newestRevisions(progress);
      return { trigger: due ? "scheduled" : "manual", result };
    } catch (error) {
      // Other failures (for example HTTP 503) don't impose a new delay,
      // but must not erase a previous batch or a committed automatic update.
      const reason =
        error instanceof GitHubReserveError
          ? allowance.defer(error, branches.size)
          : error instanceof GitHubRateLimitError
            ? "github"
            : error instanceof SourceNetworkError
              ? "network"
              : "failed";
      const recoverable = independent
        ? new Map([...reconcile(skills, previous.progress), ...progress])
        : progress;
      if (reason !== "failed" || recoverable.size) {
        interruption = {
          reason,
          retryAt:
            error instanceof GitHubReserveError ||
            error instanceof GitHubRateLimitError
              ? error.retryAt
              : now() + (reason === "network" ? 10_000 : 0),
          checked: outcomes(skills, recoverable).checked,
          progress: [...recoverable.values()],
          scheduledProgress: independent
            ? [...progress.values()]
            : previous?.scheduledProgress,
          total: skills.length,
          manual:
            !!independent ||
            (state.kind === "running" && state.hasManualCaller),
        };
      }
      throw error;
    } finally {
      // Exit leaves the previous schedule intact. Already placed Skills are
      // in the manifest, so a due check can finish the rest on relaunch.
      if (!isQuitting()) {
        const at = now();
        if (newest) {
          await allowance.checkSucceeded();
          lastCheck = {
            at,
            finishedAt: at,
            newest,
            outcome: "completed",
            cooldownUntil: at + checkCooldownMs,
          };
        } else {
          // A manual failure leaves an existing schedule intact. Without a
          // previous check, start the normal interval instead of retrying on
          // focus. Either way, what the last one covered may be out of date.
          const schedule = due
            ? {
                at,
                finishedAt: lastCheck?.finishedAt,
                outcome: "retry" as const,
              }
            : (lastCheck ?? { at, outcome: "completed" as const });
          lastCheck = {
            ...schedule,
            newest: undefined,
            interruption,
          };
        }
        await history.save(lastCheck, checked);
      }
    }
  }

  async function eligibility(): Promise<UpdateCheckProgress> {
    const {
      retryAt: limitedUntil,
      reserveUntil,
      anonymous,
    } = await allowance.current();
    const retryAt = Math.max(limitedUntil ?? 0, reserveUntil ?? 0);
    const savedFailure = lastCheck?.interruption;
    let interruption;
    if (savedFailure) {
      const skills = (await readManifest()).listSkills();
      interruption = {
        reason: savedFailure.reason,
        retryAt: savedFailure.retryAt,
        manual: savedFailure.manual,
        total: skills.length,
        ...outcomes(skills, reconcile(skills, savedFailure.progress)),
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
    },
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
    async check(
      trigger: CheckTrigger,
      autoApply: AutoApply
    ): Promise<UpdateCheckResult> {
      if (state.kind === "idle") {
        state = {
          kind: "running",
          hasManualCaller: trigger === "manual",
          result: allowance.runSourceOperation("check", (adapter) =>
            runCheck(trigger, autoApply, adapter).finally(() => {
              // A click during the save must not join an already skipped check.
              state = { kind: "idle" };
            })
          ),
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
      const compareUrl = allowance.compareUrl?.(skill.source, commitSha);
      return { kind, commitSha, compareUrl };
    },
    requireUpdate,
    reject,
    forget(name: string) {
      checked.delete(name);
    },
    async download(
      requests: SkillUpdateRequest[],
      mode: "manual" | "automatic",
      adapter: SourceAdapter
    ): Promise<SkillUpdateDownload[]> {
      const installed = await readManifest();
      const check = mode === "manual" ? adapter.createUpdateCheck() : undefined;
      const seen = new Set<string>();
      const downloads: SkillUpdateDownload[] = [];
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
          await check?.(skill.source);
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
          // Unless another check has answered since.
          if (
            mode === "manual" &&
            error instanceof SourceUnavailableError &&
            resultFor(skill) === update
          )
            await reject(skill, commitSha, error);
          throw error;
        }
      }
      return downloads;
    },
  };
}
