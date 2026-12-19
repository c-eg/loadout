import type { CoreSandbox } from "../../../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";

export async function installLibraryPair(sandbox: CoreSandbox) {
  await sandbox.installSkill("acme/documents", pdfToolsFiles, []);
  await sandbox.installSkill("studio/presentations", slidesFiles, []);
}
