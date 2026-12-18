import type {
  CompletedUpdateCheck,
  LibrarySkill,
  SkillUpdateRequest,
  UpdateCheckResult,
  UpdateCheckState,
  UpdateSettings,
} from "../api";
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
import type { LastCheck, UpdateHistoryFile } from "./update-history-file";

const retryDelayMs = 15 * 60_000;
export const checkCooldownMs = 60_000;
const intervalMs = { "6h": 6 * 3_600_000, daily: 24 * 3_600_000 };

type CheckTrigger = "manual" | "scheduled";
type AutoApply = (requests: SkillUpdateRequest[]) => Promise<{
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
  adapter: SourceAdapter,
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
    if (
      entry &&
      isSameSkillSource(entry.installed, source) &&
      entry.installed.branch === source.branch &&
      entry.installed.commitSha === source.commitSha
    ) {
      return entry.result;
    }
  }

  function unavailable(skill: ManagedSkill, error: SourceUnavailableError) {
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

  async function runCheck(
    trigger: CheckTrigger,
    autoApply: AutoApply
  ): Promise<CheckRun | undefined> {
    const { frequency, autoApplyUpdates } = await getSettings();
    const due =
      trigger === "scheduled" && checkIsDue(frequency, lastCheck, now());
    // A click while reading preferences still counts when the timer isn't due.
    const requestedManually = state.kind === "running" && state.hasManualCaller;
    if (!due && !requestedManually) return;
    const check = adapter.createUpdateCheck();
    const skills = (await manifest.read()).listSkills();
    if (!skills.length) return;
    const available: SkillUpdateRequest[] = [];
    // A removal or manual update can evict a cached result during the next
    // lookup. Keep this run's attempts independent of that cache.
    const failures = new Map<string, string>();
    let completed = false;
    let progress = 0;
    let interruption: LastCheck["interruption"];
    try {
      for (const skill of skills) {
        try {
          const result = await check(skill.source);
          if (result) {
            checked.set(skill.name, { installed: skill.source, result });
            available.push({
              skillName: skill.name,
              commitSha: result.commitSha,
            });
          } else checked.delete(skill.name);
          progress++;
        } catch (error) {
          if (!(error instanceof SourceUnavailableError)) throw error;
          unavailable(skill, error);
          failures.set(skill.name, error.message);
        }
      }
      // Verification during automatic download can also uncover a lost Source.
      const automatic =
        autoApplyUpdates && available.length
          ? await autoApply(available)
          : undefined;
      for (const [name, reason] of automatic?.failures ?? [])
        failures.set(name, reason);
      const applied = automatic?.applied ?? 0;
      const result: CompletedUpdateCheck = {
        kind: "completed",
        applied,
        checked: skills.length - failures.size,
        available: available.length - applied - (automatic?.failures.size ?? 0),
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
      if (error instanceof SourceNetworkError) {
        interruption = {
          reason: "network",
          retryAt: now() + 10_000,
          checked: progress,
          total: skills.length,
          manual: state.kind === "running" && state.hasManualCaller,
        };
      }
      throw error;
    } finally {
      const at = now();
      if (completed) {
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
        lastCheck = { ...schedule, interruption };
      }
      await history.save(lastCheck, checked);
    }
  }

  function getCheckState(): UpdateCheckState {
    const interruption = lastCheck?.interruption;
    if (state.kind === "running") return { kind: "running", interruption };
    const cooldown =
      lastCheck?.outcome === "completed" ? lastCheck.cooldownUntil : undefined;
    const time = now();
    if (
      interruption &&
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
    getCheckState,
    async check(
      trigger: CheckTrigger,
      autoApply: AutoApply
    ): Promise<UpdateCheckResult> {
      if (state.kind === "idle") {
        if (getCheckState().kind === "waiting") return { kind: "skipped" };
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
      const compareUrl = adapter.compareUrl?.(skill.source, commitSha);
      return { kind, commitSha, compareUrl };
    },
    requireUpdate,
    forget(name: string) {
      checked.delete(name);
    },
    async download(
      requests: SkillUpdateRequest[],
      mode: "manual" | "automatic"
    ) {
      const installed = await manifest.read();
      const check = adapter.createUpdateCheck();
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
            unavailable(skill, error);
            if (mode === "automatic") {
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
