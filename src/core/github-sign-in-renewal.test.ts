import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfToolsFiles } from "./testing/skill-fixtures";
import { gate } from "./testing/gate";
import { useCoreSandbox } from "./testing/core-sandbox";
import { signInSteps } from "./testing/sign-in";

const sandbox = useCoreSandbox();
const { signIn } = signInSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

describe("GitHub Device Flow", () => {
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
});
