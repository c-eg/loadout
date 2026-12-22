import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfToolsFiles, slidesFiles } from "./testing/skill-fixtures";
import { withAllowance } from "./testing/fake-github-account";
import { gate } from "./testing/gate";
import { filesIn } from "./testing/folder-files";
import type { CoreEngine } from "./api";
import {
  delayBranchResponse,
  disconnectGitHub,
  previewOnlySkill,
  useCoreSandbox,
} from "./testing/core-sandbox";

const sandbox = useCoreSandbox();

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
    expect(await restarted.checkForUpdates()).toEqual({ kind: "skipped" });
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
    expect(await engine.checkForUpdates()).toEqual({ kind: "skipped" });
    await engine.signOutOfGitHub();
    expect(await engine.checkForUpdates()).toEqual({ kind: "skipped" });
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
  it("shares a pending approval between overlapping polls and cancels during a keychain save", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { secretStore } = sandbox.account;
    const { write } = secretStore;
    let save!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => {
      save = resolve;
    });
    const saving = new Promise<void>((resolve) => {
      entered = resolve;
    });
    secretStore.write = async (value) => {
      entered();
      await blocked;
      await write(value);
    };
    const engine = sandbox.launchEngine();
    await engine.startGitHubSignIn();
    vi.setSystemTime(Date.now() + 5000);
    const first = engine.pollGitHubSignIn();
    const second = engine.pollGitHubSignIn();
    await saving;
    const cancelled = engine.cancelGitHubSignIn();
    save();
    await cancelled;
    expect(await first).toEqual({ kind: "signed-out" });
    expect(await second).toEqual({ kind: "signed-out" });
    expect(await sandbox.launchEngine().getGitHubStatus()).toEqual({
      kind: "signed-out",
    });
  });
  it.each(["read", "remove"] as const)(
    "stops using credentials and reports a failed secret-store %s until cleared",
    async (operation) => {
      sandbox.github.publish("acme/private", {
        files: pdfToolsFiles,
        private: true,
      });
      await signIn();
      const { secretStore } = sandbox.account;
      const fail = vi
        .spyOn(secretStore, operation)
        .mockRejectedValue(new Error("ghu_fixture"));
      const engine = sandbox.launchEngine();
      if (operation === "remove")
        await engine.signOutOfGitHub().catch(() => undefined);
      const problem = await engine.getGitHubStatus();
      expect(problem.kind).toBe("storage-error");
      expect(JSON.stringify(problem)).not.toContain("ghu_fixture");
      await expect(engine.previewSource("acme/private")).rejects.toThrow(
        /no public/
      );
      fail.mockRestore();
      await engine.signOutOfGitHub();
      expect(await sandbox.launchEngine().getGitHubStatus()).toEqual({
        kind: "signed-out",
      });
    }
  );
  it("keeps public Sources usable and never starts Device Flow without protected storage", async () => {
    sandbox.github.publish("acme/public", { files: pdfToolsFiles });
    sandbox.account.secretStore.isAvailable = async () => false;
    const request = vi.spyOn(sandbox.account, "request");
    const engine = sandbox.launchEngine();
    expect(await engine.startGitHubSignIn()).toMatchObject({
      kind: "unavailable",
      message: expect.stringMatching(/secure storage/i),
    });
    expect(request).not.toHaveBeenCalled();
    expect(await installPdfTools(engine, "acme/public")).toEqual(pdfToolsFiles);
    for (const [, init] of request.mock.calls) {
      expect(new Headers(init.headers).has("authorization")).toBe(false);
    }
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

  it("invalidates a rejected credential even when the allowance cache cannot be written", async () => {
    await mkdir(join(sandbox.dataDir, "github-allowance.json"), {
      recursive: true,
    });
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) =>
      url.includes("/repos/")
        ? new Response(null, {
            status: 401,
            headers: { "X-RateLimit-Remaining": "40" },
          })
        : request(url, init);
    const engine = await signIn();
    await expect(engine.previewSource("acme/tools")).rejects.toThrow(
      /sign in again/i
    );
    expect(await engine.getGitHubStatus()).toEqual({ kind: "reauthorize" });
    expect(await sandbox.account.secretStore.read()).toBeUndefined();
  });

  it("renews once when GitHub rejects access before local expiry", async () => {
    const repository = "acme/private";
    sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
    const { request, refreshes } = sandbox.account;
    let rejected = false;
    sandbox.account.request = async (url, init) => {
      if (url.includes("/repos/") && !rejected) {
        rejected = true;
        return new Response(null, { status: 401 });
      }
      return request(url, init);
    };
    const engine = await signIn();
    await engine.previewSource(repository);
    expect(refreshes).toEqual(["ghr_fixture"]);
    expect(await engine.getGitHubStatus()).toMatchObject({ kind: "signed-in" });
  });

  it("never retries a delayed 401 under a later sign-in", async () => {
    const { request, refreshes } = sandbox.account;
    const started = gate();
    const pending = gate();
    sandbox.account.request = async (url, init) => {
      if (!url.includes("/repos/")) return request(url, init);
      started.release();
      await pending.waiting;
      return new Response(null, { status: 401 });
    };
    const engine = await signIn();
    const preview = engine.previewSource("acme/private");
    await started.waiting;
    await engine.signOutOfGitHub();
    await engine.startGitHubSignIn();
    vi.setSystemTime(Date.now() + 5000);
    await engine.pollGitHubSignIn();
    pending.release();
    await expect(preview).rejects.toThrow(/sign in again/i);
    expect(refreshes).toEqual([]);
    expect(await engine.getGitHubStatus()).toMatchObject({ kind: "signed-in" });
  });

  it("keeps branch validators across renewal but drops them on sign-out", async () => {
    sandbox.github.publish("acme/tools", { files: pdfToolsFiles });
    const engine = await signIn();
    await engine.previewSource("acme/tools");
    vi.setSystemTime(Date.now() + 28800000 - 30000);
    await engine.previewSource("acme/tools");
    expect(sandbox.account.refreshes).toEqual(["ghr_fixture"]);
    expect(sandbox.github.branchRequests.at(-1)?.status).toBe(304);
    await engine.signOutOfGitHub();
    await engine.previewSource("acme/tools");
    expect(sandbox.github.branchRequests.at(-1)?.status).toBe(200);
  });

  it("keeps the same account when reopening the profile after eight hours", async () => {
    const repository = "acme/private";
    sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
    await signIn();
    vi.setSystemTime(Date.now() + 28800000);
    const reopened = sandbox.launchEngine();
    expect(await reopened.getGitHubStatus()).toMatchObject({
      kind: "signed-in",
      login: "octocat",
    });
    expect(sandbox.account.refreshes).toEqual([]);
    await Promise.all([
      reopened.previewSource(repository),
      reopened.previewSource(repository),
    ]);
    expect(sandbox.account.refreshes).toEqual(["ghr_fixture"]);
    vi.setSystemTime(Date.now() + 28800000);
    await sandbox.launchEngine().previewSource(repository);
    expect(sandbox.account.refreshes).toEqual(["ghr_fixture", "ghr_rotated1"]);
  });
  it("can still use a previous version's saved sign-in until its access expires", async () => {
    await sandbox.account.secretStore.write(
      JSON.stringify({
        login: "octocat",
        accessToken: "ghu_fixture",
        expiresAt: Date.now() + 60000,
      })
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    expect(await engine.getGitHubStatus()).toMatchObject({ kind: "signed-in" });
    vi.setSystemTime(Date.now() + 60000);
    expect(await engine.getGitHubStatus()).toEqual({ kind: "reauthorize" });
    expect(sandbox.account.refreshes).toEqual([]);
  });
  it("keeps the saved account through a temporary renewal failure", async () => {
    sandbox.github.publish("acme/private", {
      files: pdfToolsFiles,
      private: true,
    });
    await signIn();
    const saved = await sandbox.account.secretStore.read();
    vi.setSystemTime(Date.now() + 28800000);
    sandbox.account.replies.push({
      error: "temporarily_unavailable",
      error_description: "ghr_fixture",
    });
    const engine = sandbox.launchEngine();
    await expect(engine.previewSource("acme/private")).rejects.toThrow(
      /try again/i
    );
    expect(await sandbox.account.secretStore.read()).toBe(saved);
    await engine.previewSource("acme/private");
    expect(sandbox.account.refreshes).toEqual(["ghr_fixture", "ghr_fixture"]);
  });
  it.each(["aborted", "late"])(
    "stays signed out when renewal is %s",
    async (outcome) => {
      await signIn();
      vi.setSystemTime(Date.now() + 28800000);
      const { request } = sandbox.account;
      const started = gate();
      const pending = gate();
      sandbox.account.request = async (url, init) => {
        started.release();
        await pending.waiting;
        if (outcome === "aborted") init.signal?.throwIfAborted();
        return request(url, init);
      };
      const engine = sandbox.launchEngine();
      const preview = engine.previewSource("acme/private");
      await started.waiting;
      await engine.signOutOfGitHub();
      pending.release();
      await expect(preview).rejects.toThrow(/sign in again/i);
      expect(await engine.getGitHubStatus()).toEqual({ kind: "signed-out" });
      expect(await sandbox.account.secretStore.read()).toBeUndefined();
    }
  );
  it("reports a secure storage failure without using the unsaved renewal", async () => {
    const engine = await signIn();
    vi.setSystemTime(Date.now() + 28800000);
    sandbox.account.secretStore.write = async () => {
      throw new Error("ghr_fixture");
    };
    await expect(engine.previewSource("acme/private")).rejects.toThrow(
      /save your renewed GitHub sign-in securely/i
    );
    const status = await engine.getGitHubStatus();
    expect(status.kind).toBe("storage-error");
    expect(JSON.stringify(status)).not.toContain("ghr_fixture");
    await engine.signOutOfGitHub();
    expect(await sandbox.account.secretStore.read()).toBeUndefined();
  });
  it("recognizes an invalid refresh token in an HTTP 400 response", async () => {
    await signIn();
    vi.setSystemTime(Date.now() + 28800000);
    sandbox.account.request = async () =>
      Response.json({ error: "bad_refresh_token" }, { status: 400 });
    const engine = sandbox.launchEngine();
    await expect(engine.previewSource("acme/private")).rejects.toThrow(
      /sign in again/i
    );
    expect(await engine.getGitHubStatus()).toEqual({ kind: "reauthorize" });
    expect(await sandbox.account.secretStore.read()).toBeUndefined();
  });
  it.each(["expired", "revoked", "bad refresh token"])(
    "clears %s authorization and prompts for sign-in again",
    async (reason) => {
      sandbox.github.publish("acme/public", { files: pdfToolsFiles });
      const engine = await signIn();
      if (reason === "expired") vi.setSystemTime(Date.now() + 15897600000);
      else if (reason === "bad refresh token") {
        vi.setSystemTime(Date.now() + 28800000);
        sandbox.account.replies.push({ error: "bad_refresh_token" });
      } else sandbox.github.revokeAccess();
      await expect(engine.previewSource("acme/public")).rejects.toThrow(
        /sign in again in Settings/i
      );
      expect(await engine.getGitHubStatus()).toEqual({ kind: "reauthorize" });
      expect(await sandbox.account.secretStore.read()).toBeUndefined();
      expect(await engine.previewSource("acme/public")).toMatchObject({
        repository: "acme/public",
      });
    }
  );
  it("authenticates discovery and all files of a private Skill until sign-out", async () => {
    sandbox.github.publish("acme/private", {
      files: pdfToolsFiles,
      private: true,
    });
    sandbox.github.publish("acme/public", { files: pdfToolsFiles });
    await sandbox.enableTargets("cursor");
    const engine = await signIn();
    const { skills } = await engine.previewSource("acme/private");
    await engine.installSkills([
      { source: skills[0]!.source, targetIds: ["cursor"] },
    ]);
    expect(
      await filesIn(join(sandbox.skillsFolderOf("cursor"), "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    for (const file of ["library.json", "targets.json"]) {
      expect(await readFile(join(sandbox.dataDir, file), "utf8")).not.toMatch(
        /ghu_fixture|ghr_fixture/
      );
    }
    expect(await sandbox.account.secretStore.read()).toContain("ghr_fixture");
    await engine.signOutOfGitHub();
    await expect(engine.previewSource("acme/private")).rejects.toThrow(
      /no public/
    );
    expect(await engine.previewSource("acme/public")).toMatchObject({
      repository: "acme/public",
    });
  });
  it.each(["token", "identity", "storage"])(
    "keeps %s errors private and discards unverified or unsaved credentials",
    async (step) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const { request, secretStore } = sandbox.account;
      if (step === "storage")
        secretStore.write = async () => {
          throw new Error("ghu_fixture");
        };
      sandbox.account.request = async (url, init) => {
        if (step === "token" && url.endsWith("access_token"))
          return new Response("ghu_fixture");
        if (step === "identity" && url.endsWith("/user"))
          return Response.json({ login: "octocat" }, { status: 401 });
        return request(url, init);
      };
      const engine = sandbox.launchEngine();
      await engine.startGitHubSignIn();
      vi.setSystemTime(Date.now() + 5000);
      await expect(engine.pollGitHubSignIn()).rejects.toThrow(
        step === "storage"
          ? "Couldn't save your GitHub sign-in securely."
          : "GitHub couldn't finish sign-in. Try again."
      );
      expect(await engine.getGitHubStatus()).toEqual({ kind: "signed-out" });
      expect(await secretStore.read()).toBeUndefined();
    }
  );
  it.each([
    "untrusted verification URL",
    "invalid interval",
    "invalid user code",
    "invalid device code",
  ])("rejects an %s before displaying a code", async (problem) => {
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      const code = (await (await request(url, init)).json()) as Record<
        string,
        unknown
      >;
      switch (problem) {
        case "untrusted verification URL":
          code.verification_uri = "https://example.org";
          break;
        case "invalid interval":
          code.interval = 0;
          break;
        case "invalid user code":
          code.user_code = "private response detail";
          break;
        case "invalid device code":
          code.device_code = "";
          break;
      }
      return Response.json(code);
    };
    const engine = sandbox.launchEngine();
    await expect(engine.startGitHubSignIn()).rejects.toThrow(
      "GitHub couldn't start sign-in"
    );
    expect(await engine.getGitHubStatus()).toEqual({ kind: "signed-out" });
  });
  it("cancels a pending poll, ignoring a late approval even after a new attempt starts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { request } = sandbox.account;
    let release!: () => void;
    let received!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      received = resolve;
    });
    sandbox.account.request = async (url, init) => {
      if (url.endsWith("/access_token")) {
        received();
        await pending;
      }
      return request(url, init);
    };
    const engine = sandbox.launchEngine();
    await engine.startGitHubSignIn();
    vi.setSystemTime(Date.now() + 5000);
    const poll = engine.pollGitHubSignIn();
    await started;
    await engine.cancelGitHubSignIn();
    expect(await engine.getGitHubStatus()).toEqual({ kind: "signed-out" });
    await engine.startGitHubSignIn();
    release();
    await poll;
    expect(await engine.getGitHubStatus()).toMatchObject({ kind: "pending" });
    expect(await sandbox.account.secretStore.read()).toBeUndefined();
  });
  it.each(["expired_token", "access_denied", "local timeout"])(
    "ends a pending sign-in on %s and allows a fresh attempt",
    async (reason) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      sandbox.account.replies.push({
        error: reason,
        error_description: "private response detail",
      });
      const engine = sandbox.launchEngine();
      await engine.startGitHubSignIn();
      vi.setSystemTime(
        Date.now() + (reason === "local timeout" ? 900000 : 5000)
      );
      expect(await engine.pollGitHubSignIn()).toEqual({
        kind: reason === "access_denied" ? "denied" : "expired",
      });
      expect(await engine.startGitHubSignIn()).toMatchObject({
        kind: "pending",
      });
    }
  );
  it("honours the interval even on early polls and keeps GitHub's slow-down for later attempts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    sandbox.account.replies.push(
      { error: "slow_down", interval: 12 },
      { error: "authorization_pending" }
    );
    const engine = sandbox.launchEngine();
    await engine.startGitHubSignIn();
    expect(await engine.pollGitHubSignIn()).toMatchObject({
      retryAfterMs: 5000,
    });
    vi.setSystemTime(Date.now() + 5000);
    expect(await engine.pollGitHubSignIn()).toMatchObject({
      retryAfterMs: 12000,
    });
    vi.setSystemTime(Date.now() + 12000);
    expect(await engine.pollGitHubSignIn()).toMatchObject({
      retryAfterMs: 12000,
    });
    vi.setSystemTime(Date.now() + 12000);
    expect(await engine.pollGitHubSignIn()).toMatchObject({
      kind: "signed-in",
    });
  });
  it("shows only the user code and restores the verified account after restart until sign-out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    expect(await engine.getGitHubStatus()).toEqual({ kind: "signed-out" });

    expect(await engine.startGitHubSignIn()).toEqual({
      kind: "pending",
      userCode: "WDJB-MJHT",
      retryAfterMs: 5000,
    });
    vi.setSystemTime(Date.now() + 5000);
    const signedIn = {
      kind: "signed-in",
      login: "octocat",
      expiresAt: Date.now() + 15897600000,
    };
    expect(await engine.pollGitHubSignIn()).toEqual(signedIn);
    const restarted = sandbox.launchEngine();
    expect(await restarted.getGitHubStatus()).toEqual(signedIn);

    await restarted.signOutOfGitHub();
    expect(await sandbox.launchEngine().getGitHubStatus()).toEqual({
      kind: "signed-out",
    });
  });
});
