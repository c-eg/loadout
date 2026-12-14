import type {
  LibrarySkill,
  SkillSource,
  SkillUpdateRequest,
  UpdateSettings,
} from "../api";
import { createSerialQueue } from "../serial-queue";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";
import { downloadSkill } from "../sources/download-skill";
import {
  SourceUnavailableError,
  type SourceAdapter,
  type SourceUpdate,
} from "../sources/source-adapter";
import type {
  LibraryManifestFile,
  ManagedSkill,
} from "./library-manifest-file";
import { isSameSkillSource } from "./library-status";

interface CheckedRevision {
  installed: SkillSource;
  result: SourceUpdate | { kind: "unavailable"; reason: string };
}

interface CheckHistory {
  lastCheckedAt: number;
  revisions: [string, CheckedRevision][];
}

// Keep the timestamp and its results together so a fresh launch can show
// pending updates offline. Only the adapter can supply an external URL.
export async function createLibraryUpdates(
  adapter: SourceAdapter,
  manifest: LibraryManifestFile,
  historyPath: string,
  getSettings: () => Promise<UpdateSettings>,
  now: () => number
) {
  const history = await readJsonFile<CheckHistory | undefined>(
    historyPath,
    undefined
  ).catch(() => undefined);
  let lastCheckedAt = history?.lastCheckedAt;
  const checked = new Map(history?.revisions);
  const runChecksSerially = createSerialQueue();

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

  return {
    check(
      trigger: "manual" | "scheduled",
      autoApply: (requests: SkillUpdateRequest[]) => Promise<void>
    ) {
      return runChecksSerially(async () => {
        const { frequency, autoApplyUpdates } = await getSettings();
        if (trigger === "scheduled") {
          if (frequency === "manual") return false;
          const interval = (frequency === "6h" ? 6 : 24) * 3_600_000;
          if (lastCheckedAt !== undefined && now() - lastCheckedAt < interval)
            return false;
        }
        const check = adapter.createUpdateCheck();
        const skills = (await manifest.read()).listSkills();
        if (!skills.length) return false;
        const available: SkillUpdateRequest[] = [];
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
          } catch (error) {
            if (!(error instanceof SourceUnavailableError)) throw error;
            unavailable(skill, error);
          }
        }
        lastCheckedAt = now();
        await writeJsonFileAtomically(historyPath, {
          lastCheckedAt,
          revisions: [...checked],
        });
        if (autoApplyUpdates && available.length) await autoApply(available);
        return true;
      });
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
    async download(requests: SkillUpdateRequest[]) {
      const installed = await manifest.read();
      const check = adapter.createUpdateCheck();
      const seen = new Set<string>();
      const downloads = [];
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
          )
            unavailable(skill, error);
          throw error;
        }
      }
      return downloads;
    },
  };
}
