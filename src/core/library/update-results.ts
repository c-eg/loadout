import { sameRevision } from "../../shared/source-location";
import { GitHubSsoError } from "../api";
import type {
  SourceUnavailableError,
  SourceUpdate,
} from "../sources/source-adapter";
import type { ManagedSkill } from "./library-manifest-file";
import type { CheckedRevision, SkillProgress } from "./update-history-file";
import { isSameInstall, type CheckProgress } from "./update-progress";

// A manual Update can install the exact pending revision during a wait.
function wasInstalledSince(previous: SkillProgress, { source }: ManagedSkill) {
  if (previous.kind !== "available" && previous.kind !== "pending") {
    return false;
  }

  const { commitSha, treeSha } = previous;

  return sameRevision({ ...previous.source, commitSha, treeSha }, source);
}

// What the last look at each Skill's Source found. It only counts for the Skill
// as it was installed then.
export function createUpdateResults(checked: Map<string, CheckedRevision>) {
  // Each link is only good for an hour, so it is never saved with its result.
  const ssoUrls = new WeakMap<object, string>();

  function resultFor(
    skill: ManagedSkill
  ): CheckedRevision["result"] | undefined {
    const entry = checked.get(skill.name);

    if (entry && isSameInstall({ ...entry, source: entry.installed }, skill)) {
      return entry.result;
    }
  }

  function record(
    { name, source, installation }: ManagedSkill,
    result: CheckedRevision["result"] | undefined
  ) {
    if (result) {
      checked.set(name, { installed: source, installation, result });
    } else {
      checked.delete(name);
    }
  }

  // Whether what a Skill's progress says is still what Loadout knows about it.
  function stillHolds(previous: SkillProgress, skill: ManagedSkill) {
    if (!sameRevision(previous.source, skill.source)) {
      return false;
    }

    const kind = resultFor(skill)?.kind ?? "unchanged";

    return (
      previous.kind === kind ||
      (previous.kind === "pending" && kind === "available") ||
      (previous.kind === "applied" && kind === "unchanged")
    );
  }

  return {
    checked,
    resultFor,
    record,

    markUnavailable(skill: ManagedSkill, error: SourceUnavailableError) {
      const result = { kind: "unavailable", reason: error.message } as const;

      if (error instanceof GitHubSsoError && error.url) {
        ssoUrls.set(result, error.url);
      }

      record(skill, result);
    },
    ssoUrlOf: (result: object) => ssoUrls.get(result),

    requireUpdate(skill: ManagedSkill, commitSha: string): SourceUpdate {
      const update = resultFor(skill);

      if (update?.kind !== "available" || update.commitSha !== commitSha) {
        throw new Error(
          `Check for updates again before updating ${skill.name}.`
        );
      }

      return update;
    },

    // What is left of an earlier check's progress, now that Skills may have been
    // removed, replaced or updated.
    reconcile(
      skills: ManagedSkill[],
      entries: SkillProgress[] = []
    ): CheckProgress {
      const progress: CheckProgress = new Map();
      const byName = new Map(entries.map((entry) => [entry.name, entry]));

      for (const skill of skills) {
        const { name, source, installation } = skill;
        const previous = byName.get(name);

        if (!previous || previous.installation !== installation) {
          continue;
        }

        // If the user installed the pending version themselves, that completes
        // the Skill without counting as an automatic update.
        if (wasInstalledSince(previous, skill)) {
          progress.set(name, { name, source, installation, kind: "unchanged" });
        } else if (stillHolds(previous, skill)) {
          progress.set(name, previous);
        }
      }

      return progress;
    },
  };
}

export type UpdateResults = ReturnType<typeof createUpdateResults>;
