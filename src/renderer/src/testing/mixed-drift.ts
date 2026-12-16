import type { CoreSandbox } from "../../../core/testing/core-sandbox";
import { removePath } from "../../../core/testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
} from "../../../core/testing/skill-fixtures";

export async function installWithMixedDrift(sandbox: CoreSandbox) {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
    "claude-code",
    "cursor",
  ]);
  await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
  await removePath(sandbox.skillFolderIn("claude-code", "pdf-tools"));
}
