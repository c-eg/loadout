import type { SkillSource } from "../api";
import { hashSkillFiles } from "../skills/skill-content-hash";
import { skillEntryPoint } from "../skills/folder-contents";
import { inspectSkill } from "../skills/skill-inspector";
import { SourceUnavailableError, type SourceAdapter } from "./source-adapter";

export async function downloadSkill(
  adapter: SourceAdapter,
  source: SkillSource,
  onFileDownloaded?: (totalFiles: number) => void
) {
  const files = await adapter.fetchPreviewedRevision(source, onFileDownloaded);
  const inspection = inspectSkill(
    files.map((file) => file.path),
    files.find((file) => file.path === skillEntryPoint)?.content
  );

  if (!inspection.valid) {
    throw new SourceUnavailableError(inspection.problem);
  }

  const { name, description } = inspection.skill;

  return { files, name, description, contentHash: hashSkillFiles(files) };
}
