import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfToolsFiles, slidesFiles } from "./testing/skill-fixtures";
import { connectSteps } from "./testing/connect-github";
import { withAllowance } from "./testing/fake-github-account";
import {
  delayBranchResponse,
  disconnectGitHub,
  useCoreSandbox,
} from "./testing/core-sandbox";

const sandbox = useCoreSandbox();
const { installPdfTools, connect } = connectSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

describe("what a GitHub CLI connection changes", () => {
  it("rechecks a previously private Source on explicit retry after connecting", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    sandbox.github.publish("acme/tools", {
      files: pdfToolsFiles,
      private: true,
    });
    const { request } = sandbox.account;
    sandbox.account.request = (url, init) =>
      url.includes("/slides/branches/")
        ? Promise.resolve(new Response(null, { status: 429 }))
        : request(url, init);
    const engine = sandbox.launchEngine();
    await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      interruption: { unavailable: 1 },
    });
    sandbox.account.request = request;
    const before = sandbox.github.branchRequests.length;
    const connected = await connect();
    expect(sandbox.github.branchRequests).toHaveLength(before);
    expect(await connected.checkForUpdates()).toMatchObject({
      checked: 2,
      unavailable: 0,
    });
  });

  it("keeps a reserve wait with anonymous access and never retries on account changes", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const { request } = sandbox.account;
    const reset = Math.floor(Date.now() / 1000) + 900;
    sandbox.account.request = async (url, init) => {
      const response = await request(url, init);

      return url.includes("/repos/")
        ? withAllowance(response, 5, reset)
        : response;
    };
    const engine = sandbox.launchEngine();
    await engine.previewSource("acme/tools");
    const before = sandbox.github.branchRequests.length;
    await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
    await connect(engine);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      kind: "idle",
      interruption: { reason: "reserve", manual: true },
    });
    await engine.disconnectGitHub();
    expect(await engine.getUpdateCheckState()).toMatchObject({
      kind: "waiting",
      reason: "reserve",
      anonymous: true,
      retryAt: reset * 1000,
    });
    expect(sandbox.github.branchRequests).toHaveLength(before);
  });

  it("reserves requests across simultaneous automatic blob downloads and leaves manual Update available", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const files = { ...pdfToolsFiles, guide: "new" };
    const { commitSha } = sandbox.github.publish("acme/tools", { files });
    const { request } = sandbox.account;
    let blobs = 0;
    let remaining = 9;
    sandbox.account.request = async (url, init) => {
      if (url.includes("/git/blobs/")) {
        blobs++;
      }

      const response = await request(url, init);

      if (!url.includes("/repos/")) {
        return response;
      }

      if (response.status === 304) {
        return response;
      }

      return withAllowance(
        response,
        --remaining,
        Math.floor(Date.now() / 1000) + 3600,
        5000
      );
    };
    const engine = await connect();
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: true,
    });
    await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
    expect(sandbox.github.branchRequests.at(-1)?.status).toBe(200);
    expect(blobs).toBe(1);
    expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe(
      "available"
    );
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect(sandbox.github.branchRequests.at(-1)?.status).toBe(304);
    expect((await engine.listLibrarySkills())[0]?.source.commitSha).toBe(
      commitSha
    );
  });

  it("restores each account's wait and the anonymous reset learned from a 304", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    let attempts = 0;
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (url.includes("/branches/")) {
        attempts++;

        if (new Headers(init.headers).has("Authorization")) {
          return new Response(null, {
            status: 429,
            headers: {
              "Retry-After": "120",
              "X-RateLimit-Remaining": "0",
              "X-RateLimit-Reset": "200",
            },
          });
        }

        const response = await request(url, init);

        if (response.status === 304) {
          return new Response(null, {
            status: 304,
            headers: {
              "X-RateLimit-Limit": "60",
              "X-RateLimit-Remaining": "0",
              "X-RateLimit-Reset": "900",
            },
          });
        }

        return response;
      }

      return request(url, init);
    };
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    vi.setSystemTime(60_000);
    await engine.checkForUpdates();
    const anonymous = {
      kind: "waiting",
      reason: "github",
      anonymous: true,
      retryAt: 900_000,
    };
    expect(await engine.getUpdateCheckState()).toMatchObject(anonymous);
    vi.setSystemTime(125_000);
    await engine.connectGitHub();
    await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
    const connected = {
      kind: "waiting",
      reason: "github",
      anonymous: false,
      retryAt: 245_000,
    };
    expect(await engine.getUpdateCheckState()).toMatchObject(connected);
    await engine.disconnectGitHub();
    expect(await engine.getUpdateCheckState()).toMatchObject(anonymous);
    const { cli } = sandbox.account;
    cli.tokens.set("other", "gho_other");
    sandbox.github.acceptToken("gho_other", "other");
    cli.active = "other";
    await engine.connectGitHub();
    expect(await engine.getUpdateCheckState()).toMatchObject({ kind: "idle" });
    await engine.disconnectGitHub();
    sandbox.github.acceptToken("gho_fixture", "Octocat");
    cli.tokens.set("Octocat", "gho_fixture");
    cli.active = "Octocat";
    await engine.connectGitHub();
    const restarted = sandbox.launchEngine();
    expect(await restarted.getUpdateCheckState()).toMatchObject(connected);
    // The account still has its wait if Loadout can't use it for now.
    cli.problem = { kind: "missing" };
    expect(await restarted.retryGitHub()).toMatchObject({
      kind: "needs-attention",
    });
    expect(await restarted.getUpdateCheckState()).toMatchObject(connected);
    await restarted.disconnectGitHub();
    expect(await restarted.getUpdateCheckState()).toMatchObject(anonymous);
    expect(await restarted.checkForUpdates()).toMatchObject({
      kind: "skipped",
      reason: "waiting",
    });
    expect(attempts).toBe(3);
  });

  it("attributes a late anonymous limit to the access that actually made the request", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    sandbox.github.simulateRateLimit(900);
    const delayed = delayBranchResponse(sandbox);
    const engine = sandbox.launchEngine();
    const checking = engine.checkForUpdates();
    await delayed.started;
    await engine.connectGitHub();
    delayed.release();
    await expect(checking).rejects.toThrow(/rate limit/);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      kind: "idle",
      interruption: { reason: "github", manual: true },
    });
    await engine.disconnectGitHub();
    expect(await engine.getUpdateCheckState()).toMatchObject({
      kind: "waiting",
      reason: "github",
      anonymous: true,
    });
  });

  it("keeps a failed manual check pending when connecting after its retry time", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine(undefined, () => 0);
    await expect(engine.checkForUpdates()).rejects.toThrow(
      /internet connection/
    );
    reconnect();
    const requests = sandbox.github.branchRequests.length;
    const connected = await connect();
    expect(await connected.getUpdateCheckState()).toMatchObject({
      kind: "idle",
      interruption: { reason: "network", manual: true },
    });
    expect(sandbox.github.branchRequests).toHaveLength(requests);
  });

  it("keeps the same check cooldown when connecting and disconnecting", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    await sandbox.launchEngine().checkForUpdates();
    const requests = sandbox.github.branchRequests.length;
    const engine = await connect();
    expect(await engine.checkForUpdates()).toMatchObject({
      kind: "skipped",
      reason: "waiting",
    });
    await engine.disconnectGitHub();
    expect(await engine.checkForUpdates()).toMatchObject({
      kind: "skipped",
      reason: "waiting",
    });
    expect(sandbox.github.branchRequests).toHaveLength(requests);
  });

  it("suggests connecting for a higher limit only while disconnected", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const engine = await connect();
    sandbox.github.simulateRateLimit();

    await expect(engine.checkForUpdates()).rejects.toThrow(
      /^GitHub's rate limit has been reached\. Wait a while and try again\.$/
    );

    await engine.disconnectGitHub();
    await expect(engine.checkForUpdates()).rejects.toThrow(
      "Connect GitHub CLI in Settings for a higher limit."
    );
  });

  it("installs a large private Skill without exceeding GitHub's concurrent request limit", async () => {
    const files = {
      ...pdfToolsFiles,
      ...Object.fromEntries(
        Array.from({ length: 101 }, (_, i) => [`guide-${i}.md`, String(i)])
      ),
    };
    sandbox.github.publish("acme/large", { private: true, files });
    const { request } = sandbox.account;
    let active = 0;
    sandbox.account.request = async (url, init) => {
      if (active >= 100) {
        return new Response(null, { status: 429 });
      }

      active++;

      try {
        return await request(url, init);
      } finally {
        active--;
      }
    };
    const engine = await connect();
    expect(await installPdfTools(engine, "acme/large")).toEqual(files);
  });

  it("follows a public repository rename on the GitHub API without a connection", async () => {
    sandbox.github.publish("acme/renamed", { files: pdfToolsFiles });
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (url === "https://api.github.com/repos/acme/original") {
        return Response.redirect(
          "https://api.github.com/repos/acme/renamed",
          301
        );
      }

      return request(url, init);
    };
    const preview = await sandbox.launchEngine().previewSource("acme/original");
    expect(preview.repository).toBe("acme/renamed");
  });

  it("checks only the Managed Skill's own tree for updates in a private repository", async () => {
    const repository = "acme/private";

    function publish(description: string, unrelated: string) {
      return sandbox.github.publish(repository, {
        private: true,
        files: {
          "tools/SKILL.md": pdfToolsFiles["SKILL.md"],
          "tools/notes.md": description,
          "README.md": unrelated,
        },
      });
    }

    publish("original", "v1");
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = await connect();
    const { skills } = await engine.previewSource(repository);
    await engine.installSkills([{ source: skills[0]!.source, targetIds: [] }]);
    publish("original", "v2");
    expect(await engine.checkForUpdates()).toMatchObject({ available: 0 });
    publish("updated", "v2");
    vi.setSystemTime(Date.now() + 60_000);
    expect(await engine.checkForUpdates()).toMatchObject({ available: 1 });
    await engine.disconnectGitHub();
    vi.setSystemTime(Date.now() + 60_000);
    expect(await engine.checkForUpdates()).toMatchObject({
      unavailable: 1,
      skills: [
        { unavailableReason: expect.stringMatching(/GitHub couldn't find/) },
      ],
    });
  });

  it("keeps Add Skill and manual Update working when the allowance cache cannot be written", async () => {
    await mkdir(join(sandbox.dataDir, "github-allowance.json"), {
      recursive: true,
    });
    const { request } = sandbox.account;
    const reset = Math.floor(Date.now() / 1000) + 900;
    sandbox.account.request = async (url, init) =>
      withAllowance(await request(url, init), 5, reset);
    const repository = "acme/tools";
    sandbox.github.publish(repository, { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    await installPdfTools(engine, repository);
    // The in-memory reserve must still apply even if the cache is unwritable.
    await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
    const { commitSha } = sandbox.github.publish(repository, {
      files: { ...pdfToolsFiles, guide: "new" },
    });
    sandbox.account.request = async (url, init) =>
      withAllowance(await request(url, init), 40, reset);
    const connected = await connect();
    expect(await connected.checkForUpdates()).toMatchObject({ available: 1 });
    await connected.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect((await connected.listLibrarySkills())[0]?.source.commitSha).toBe(
      commitSha
    );
  });
});
