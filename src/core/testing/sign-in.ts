import { join } from "node:path";
import { vi } from "vitest";
import { filesIn } from "./folder-files";
import type { CoreEngine } from "../api";
import { previewOnlySkill, type CoreSandbox } from "./core-sandbox";

export function signInSteps(sandbox: CoreSandbox) {
  async function installPdfTools(engine: CoreEngine, repository: string) {
    const { source } = await previewOnlySkill(engine, repository);
    await engine.installSkills([{ source, targetIds: [] }]);
    return filesIn(join(sandbox.dataDir, "library", "pdf-tools"));
  }

  async function signIn() {
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    await engine.startGitHubSignIn();
    vi.setSystemTime(Date.now() + 5000);
    await engine.pollGitHubSignIn();
    return engine;
  }

  return { installPdfTools, signIn };
}
