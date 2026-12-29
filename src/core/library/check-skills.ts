import { GitHubSsoError, type SkillUpdateRequest } from "../api";
import {
  SourceUnavailableError,
  type SourceAdapter,
} from "../sources/source-adapter";
import type { ManagedSkill } from "./library-manifest-file";
import type { CheckProgress } from "./update-progress";
import type { UpdateResults } from "./update-results";

export type AutoApply = (
  requests: SkillUpdateRequest[],
  mode: "automatic",
  adapter: SourceAdapter
) => Promise<number>;

interface SkillCheck {
  skills: ManagedSkill[];
  // Starts with what an earlier check already found, and ends with the rest.
  progress: CheckProgress;
  results: UpdateResults;
  adapter: SourceAdapter;
  autoApplyUpdates: boolean;
  autoApply: AutoApply;
  // Who GitHub sees asking. Another account may have access to more.
  account: string;
  isQuitting(): boolean;
}

// Looks for a new version of every Skill and installs those it may. False if
// Loadout closes before it is done.
export async function checkSkills({
  skills,
  progress,
  results,
  adapter,
  autoApplyUpdates,
  autoApply,
  account,
  isQuitting,
}: SkillCheck): Promise<boolean> {
  const check = adapter.createUpdateCheck();
  const carried = new Set(progress.keys());

  async function lookup(skill: ManagedSkill) {
    const { name, source, installation } = skill;
    const result = await check(source);
    results.record(skill, result);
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

  // A Source that is gone doesn't stop the others. A lost connection or a rate
  // limit does.
  function recordFailure(skill: ManagedSkill, error: unknown) {
    if (!(error instanceof SourceUnavailableError)) {
      throw error;
    }

    const { name, source, installation } = skill;
    results.markUnavailable(skill, error);
    progress.set(name, {
      name,
      source,
      installation,
      kind: "unavailable",
      reason: error.message,
      // The user can authorize the account at any time, so a retry looks again.
      account: error instanceof GitHubSsoError ? undefined : account,
    });
  }

  // False once automatic updates are off, or Loadout is closing.
  async function applyPending(skill: ManagedSkill): Promise<boolean> {
    const { name, source, installation } = skill;
    const pending = progress.get(name);

    if (
      pending?.kind !== "pending" ||
      results.resultFor(skill)?.kind !== "available"
    ) {
      return true;
    }

    try {
      // Revalidate pending revisions across retries.
      const update = carried.has(name) ? await lookup(skill) : pending;

      if (!update) {
        return true;
      }

      const { commitSha, treeSha } = update;
      const applied = await autoApply(
        [{ skillName: name, commitSha }],
        "automatic",
        adapter
      );

      if (!applied) {
        return false;
      }

      progress.set(name, {
        name,
        source: { ...source, commitSha, treeSha },
        installation,
        kind: "applied",
      });
    } catch (error) {
      recordFailure(skill, error);
    }

    return true;
  }

  for (const skill of skills) {
    if (carried.has(skill.name)) {
      continue;
    }

    if (isQuitting()) {
      return false;
    }

    try {
      await lookup(skill);
    } catch (error) {
      recordFailure(skill, error);
    }
  }

  // Commit one automatic update at a time so a later interruption can't
  // discard a window's work.
  if (autoApplyUpdates) {
    for (const skill of skills) {
      if (isQuitting()) {
        return false;
      }

      if (!(await applyPending(skill))) {
        break;
      }
    }
  }

  if (isQuitting()) {
    return false;
  }

  // A finished run may still have queued downloads if Auto-apply was
  // switched off. Those revisions now need review. Interrupted runs
  // retain pending entries for automatic revalidation on retry.
  for (const entry of progress.values()) {
    if (entry.kind === "pending") {
      entry.kind = "available";
    }
  }

  return true;
}
