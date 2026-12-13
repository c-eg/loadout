import type { LibrarySkill, SkillSource, SkillUpdateRequest } from "../api";
import { createSerialQueue } from "../serial-queue";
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

// Keep check results in this session, bound to the installed revision. Local
// changes can finish while a check is waiting on the network.
export function createLibraryUpdates(
  adapter: SourceAdapter,
  manifest: LibraryManifestFile
) {
  const checked = new Map<string, CheckedRevision>();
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
    check() {
      return runChecksSerially(async () => {
        const check = adapter.createUpdateCheck();
        for (const skill of (await manifest.read()).listSkills()) {
          try {
            const result = await check(skill.source);
            if (result)
              checked.set(skill.name, { installed: skill.source, result });
            else checked.delete(skill.name);
          } catch (error) {
            if (!(error instanceof SourceUnavailableError)) throw error;
            unavailable(skill, error);
          }
        }
      });
    },
    summary(skill: ManagedSkill): LibrarySkill["update"] {
      const result = resultFor(skill);
      if (result?.kind !== "available") return result;
      const { treeSha: _treeSha, ...summary } = result;
      return summary;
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
