import type { SkillSource, SkillUpdateRequest } from "../api";
import { downloadSkill } from "../sources/download-skill";
import {
  SourceUnavailableError,
  type SourceAdapter,
} from "../sources/source-adapter";
import type { ManagedSkill } from "./library-manifest-file";

export type SkillUpdateDownload = Awaited<ReturnType<typeof downloadSkill>> & {
  request: SkillUpdateRequest;
  source: SkillSource;
};

// The old commit can remain downloadable after its folder disappears. Verify
// the tracked location, then fetch exactly the reviewed tree.
export async function downloadUpdate({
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
