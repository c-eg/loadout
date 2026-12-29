import type { SkillSource, SkillUpdateRequest, UpdateProgress } from "../api";
import { downloadSkill } from "../sources/download-skill";
import {
  SourceUnavailableError,
  type SourceAdapter,
} from "../sources/source-adapter";
import type { LibraryManifest, ManagedSkill } from "./library-manifest-file";
import type { UpdateResults } from "./update-results";

export type SkillUpdateDownload = Awaited<ReturnType<typeof downloadSkill>> & {
  request: SkillUpdateRequest;
  source: SkillSource;
};

// The old commit can remain downloadable after its folder disappears. Verify
// the tracked location, then fetch exactly the reviewed tree.
async function downloadUpdate({
  request,
  skill,
  treeSha,
  adapter,
  check,
  onFileDownloaded,
}: {
  request: SkillUpdateRequest;
  skill: ManagedSkill;
  treeSha: string;
  adapter: SourceAdapter;
  check?: ReturnType<SourceAdapter["createUpdateCheck"]>;
  onFileDownloaded?: (totalFiles: number) => void;
}): Promise<SkillUpdateDownload> {
  const { skillName, commitSha } = request;
  await check?.(skill.source);
  const source = { ...skill.source, commitSha, treeSha };
  const download = await downloadSkill(adapter, source, onFileDownloaded);

  if (download.name !== skillName) {
    throw new SourceUnavailableError(
      `The Source now declares ${download.name} instead of ${skillName}. Check its location.`
    );
  }

  return { ...download, request, source };
}

export async function downloadUpdates({
  requests,
  mode,
  adapter,
  onProgress,
  installed,
  results,
  reject,
}: {
  requests: SkillUpdateRequest[];
  mode: "manual" | "automatic";
  adapter: SourceAdapter;
  onProgress?: (progress: UpdateProgress) => void;
  installed: LibraryManifest;
  results: UpdateResults;
  // Remembers that nobody can use an update.
  reject: (
    skill: ManagedSkill,
    commitSha: string,
    error: SourceUnavailableError
  ) => Promise<void>;
}): Promise<SkillUpdateDownload[]> {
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
    const update = results.requireUpdate(skill, commitSha);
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
        results.resultFor(skill) === update
      ) {
        await reject(skill, commitSha, error);
      }

      throw error;
    }
  }

  return downloads;
}
