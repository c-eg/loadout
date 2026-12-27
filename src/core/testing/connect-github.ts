import { join } from "node:path";
import type { CoreEngine } from "../api";
import { previewOnlySkill, type CoreSandbox } from "./core-sandbox";
import { filesIn } from "./folder-files";

export function connectSteps(sandbox: CoreSandbox) {
  async function installPdfTools(engine: CoreEngine, repository: string) {
    const { source } = await previewOnlySkill(engine, repository);
    await engine.installSkills([{ source, targetIds: [] }]);
    return filesIn(join(sandbox.dataDir, "library", "pdf-tools"));
  }

  async function connect(engine = sandbox.launchEngine()) {
    await engine.connectGitHub();
    return engine;
  }

  return { installPdfTools, connect };
}
