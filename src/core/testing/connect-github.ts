import { join } from "node:path";
import type { CoreEngine } from "../api";
import { previewOnlySkill, type CoreSandbox } from "./core-sandbox";
import { filesIn } from "./folder-files";
import { pdfToolsFiles } from "./skill-fixtures";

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

  function publishPrivate(
    repository = "acme/private",
    files: Record<string, string> = pdfToolsFiles
  ) {
    return sandbox.github.publish(repository, { files, private: true });
  }

  // For engines launched from here on.
  function afterEachBranch(then: () => void | Promise<unknown>) {
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      const response = await request(url, init);

      if (url.includes("/branches/")) {
        await then();
      }

      return response;
    };
  }

  // For engines launched from here on.
  function watchAnonymousRequests() {
    const { request } = sandbox.account;
    const anonymous: string[] = [];
    sandbox.account.request = (url, init) => {
      if (!new Headers(init.headers).has("authorization")) {
        anonymous.push(url);
      }

      return request(url, init);
    };

    return anonymous;
  }

  return {
    installPdfTools,
    connect,
    publishPrivate,
    afterEachBranch,
    watchAnonymousRequests,
  };
}
