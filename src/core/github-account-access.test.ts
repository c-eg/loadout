import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfToolsFiles, slidesFiles } from "./testing/skill-fixtures";
import { withAllowance } from "./testing/fake-github-account";
import {
  delayBranchResponse,
  disconnectGitHub,
  useCoreSandbox,
} from "./testing/core-sandbox";
import { signInSteps } from "./testing/sign-in";

const sandbox = useCoreSandbox();
const { installPdfTools, signIn } = signInSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

describe("GitHub Device Flow", () => {
  it("rechecks a previously private Source on explicit retry after signing in", async () => {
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
    const signedIn = await signIn();
    expect(sandbox.github.branchRequests).toHaveLength(before);
    expect(await signedIn.checkForUpdates()).toMatchObject({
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
    await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
    const signedIn = await signIn();
    expect(await signedIn.getUpdateCheckState()).toMatchObject({
      kind: "idle",
      interruption: { reason: "reserve", manual: true },
    });
    await signedIn.signOutOfGitHub();
    expect(await signedIn.getUpdateCheckState()).toMatchObject({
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
      if (url.includes("/git/blobs/")) blobs++;
      const response = await request(url, init);
      if (!url.includes("/repos/")) return response;
      if (response.status === 304) return response;
      return withAllowance(
        response,
        --remaining,
        Math.floor(Date.now() / 1000) + 3600,
        5000
      );
    };
    const engine = await signIn();
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: true,
    });
    await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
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
    let login = "octocat";
    let attempts = 0;
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (url.endsWith("/user")) return Response.json({ login });
      if (url.includes("/branches/")) {
        attempts++;
        if (new Headers(init.headers).has("Authorization"))
          return new Response(null, {
            status: 429,
            headers: {
              "Retry-After": "120",
              "X-RateLimit-Remaining": "0",
              "X-RateLimit-Reset": "200",
            },
          });
        const response = await request(url, init);
        if (response.status === 304)
          return new Response(null, {
            status: 304,
            headers: {
              "X-RateLimit-Limit": "60",
              "X-RateLimit-Remaining": "0",
              "X-RateLimit-Reset": "900",
            },
          });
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
    vi.setSystemTime(120_000);
    async function authorize() {
      await engine.startGitHubSignIn();
      vi.setSystemTime(Date.now() + 5000);
      await engine.pollGitHubSignIn();
    }
    await authorize();
    await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
    const signedIn = {
      kind: "waiting",
      reason: "github",
      anonymous: false,
      retryAt: 245_000,
    };
    expect(await engine.getUpdateCheckState()).toMatchObject(signedIn);
    await engine.signOutOfGitHub();
    expect(await engine.getUpdateCheckState()).toMatchObject(anonymous);
    login = "other";
    await authorize();
    expect(await engine.getUpdateCheckState()).toMatchObject({ kind: "idle" });
    await engine.signOutOfGitHub();
    login = "Octocat";
    await authorize();
    const restarted = sandbox.launchEngine();
    expect(await restarted.getUpdateCheckState()).toMatchObject(signedIn);
    await restarted.signOutOfGitHub();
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
    await engine.startGitHubSignIn();
    vi.setSystemTime(Date.now() + 5000);
    await engine.pollGitHubSignIn();
    delayed.release();
    await expect(checking).rejects.toThrow(/rate limit/);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      kind: "idle",
      interruption: { reason: "github", manual: true },
    });
    await engine.signOutOfGitHub();
    expect(await engine.getUpdateCheckState()).toMatchObject({
      kind: "waiting",
      reason: "github",
      anonymous: true,
    });
  });

  it("keeps a failed manual check pending when signing in after its retry time", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine(undefined, () => 0);
    await expect(engine.checkForUpdates()).rejects.toThrow(
      /internet connection/
    );
    reconnect();
    const requests = sandbox.github.branchRequests.length;
    const signedIn = await signIn();
    expect(await signedIn.getUpdateCheckState()).toMatchObject({
      kind: "idle",
      interruption: { reason: "network", manual: true },
    });
    expect(sandbox.github.branchRequests).toHaveLength(requests);
  });

  it("keeps the same check cooldown when signing in and out", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    await sandbox.launchEngine().checkForUpdates();
    const requests = sandbox.github.branchRequests.length;
    const engine = await signIn();
    expect(await engine.checkForUpdates()).toMatchObject({
      kind: "skipped",
      reason: "waiting",
    });
    await engine.signOutOfGitHub();
    expect(await engine.checkForUpdates()).toMatchObject({
      kind: "skipped",
      reason: "waiting",
    });
    expect(sandbox.github.branchRequests).toHaveLength(requests);
  });

  it("suggests signing in for higher rate limits only after signing out", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const engine = await signIn();
    sandbox.github.simulateRateLimit();

    await expect(engine.checkForUpdates()).rejects.toThrow(
      /^GitHub's rate limit has been reached\. Wait a while and try again\.$/
    );

    await engine.signOutOfGitHub();
    await expect(engine.checkForUpdates()).rejects.toThrow(
      "Sign in with GitHub in Settings for higher rate limits."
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
      if (active >= 100) return new Response(null, { status: 429 });
      active++;
      try {
        return await request(url, init);
      } finally {
        active--;
      }
    };
    const engine = await signIn();
    expect(await installPdfTools(engine, "acme/large")).toEqual(files);
  });

  it("follows a public repository rename on the GitHub API without signing in", async () => {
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
    const publish = (description: string, unrelated: string) =>
      sandbox.github.publish(repository, {
        private: true,
        files: {
          "tools/SKILL.md": pdfToolsFiles["SKILL.md"],
          "tools/notes.md": description,
          "README.md": unrelated,
        },
      });
    publish("original", "v1");
    const engine = await signIn();
    const { skills } = await engine.previewSource(repository);
    await engine.installSkills([{ source: skills[0]!.source, targetIds: [] }]);
    publish("original", "v2");
    expect(await engine.checkForUpdates()).toMatchObject({ available: 0 });
    publish("updated", "v2");
    vi.setSystemTime(Date.now() + 60_000);
    expect(await engine.checkForUpdates()).toMatchObject({ available: 1 });
    await engine.signOutOfGitHub();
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
    await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
    const { commitSha } = sandbox.github.publish(repository, {
      files: { ...pdfToolsFiles, guide: "new" },
    });
    sandbox.account.request = async (url, init) =>
      withAllowance(await request(url, init), 40, reset);
    const signedIn = await signIn();
    expect(await signedIn.checkForUpdates()).toMatchObject({ available: 1 });
    await signedIn.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect((await signedIn.listLibrarySkills())[0]?.source.commitSha).toBe(
      commitSha
    );
  });
});
