import { join } from "node:path";
import { expect, it } from "vitest";
import { filesIn } from "./testing/folder-files";
import { useCoreSandbox } from "./testing/core-sandbox";
import { pdfToolsFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = { ...pdfToolsFiles, guide: "new" };
const minute = 60_000;

it("reports a rate limit even when a sibling automatic download fails first", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised });
  const { request } = sandbox.account;
  let files = 0;
  sandbox.account.request = async (url, init) => {
    if (!url.startsWith("https://raw.githubusercontent.com/")) {
      return request(url, init);
    }

    if (++files === 1) {
      return new Response(null, { status: 404 });
    }

    await request(url, init);

    return new Response(null, {
      status: 429,
      headers: { "Retry-After": "90" },
    });
  };
  const engine = sandbox.launchEngine(undefined, () => 0);
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    kind: "waiting",
    reason: "github",
    retryAt: 90_000,
    interruption: { manual: true, reason: "github", available: 1 },
  });
});

it("stops at an exhausted 403 and honours the later reset across restart", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 1000;
  let attempts = 0;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (++attempts > 1) {
      return request(url, init);
    }

    return new Response(null, {
      status: 403,
      headers: {
        "Retry-After": "30",
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": "90",
      },
    });
  };

  function launch() {
    return sandbox.launchEngine(undefined, () => now);
  }

  await expect(launch().checkForUpdates()).rejects.toThrow(/rate limit/);
  now = 89_999;
  const reopened = launch();
  const startup = reopened.checkForUpdatesIfDue();
  expect(await reopened.getUpdateCheckState()).toMatchObject({
    kind: "waiting",
    reason: "github",
    retryAt: 90_000,
    anonymous: true,
    interruption: { checked: 0, total: 1, manual: true, reason: "github" },
  });
  expect(await startup).toMatchObject({ kind: "skipped", reason: "waiting" });
  expect(await reopened.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
  now++;
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
  expect(attempts).toBe(1);
  expect(await reopened.checkForUpdates()).toMatchObject({ kind: "completed" });
  expect(attempts).toBe(2);
});

it("backs off repeated secondary limits across restart without treating a permission denial as a limit", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  let attempts = 0;
  sandbox.account.request = async () => {
    attempts++;

    if (attempts === 1) {
      return Response.json(
        { message: "You have exceeded a secondary rate limit." },
        { status: 403 }
      );
    }

    if (attempts === 2) {
      return new Response(null, {
        status: 429,
        headers: {
          "Retry-After": "bad",
          "X-RateLimit-Remaining": "6",
          "X-RateLimit-Reset": "800",
        },
      });
    }

    return Response.json(
      { message: "Resource not accessible by integration" },
      {
        status: 403,
        headers: { "X-RateLimit-Remaining": "3", "X-RateLimit-Reset": "800" },
      }
    );
  };

  function launch() {
    return sandbox.launchEngine(undefined, () => now);
  }

  await expect(launch().checkForUpdates()).rejects.toThrow(/rate limit/);
  now = 59_999;
  const engine = launch();
  expect(await engine.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
  now++;
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 180_000,
  });
  now = 179_999;
  expect(await engine.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
  expect(attempts).toBe(2);
  now++;
  expect(await engine.checkForUpdates()).toMatchObject({
    kind: "completed",
    unavailable: 1,
  });
  expect(await engine.getUpdateCheckState()).toEqual({ kind: "idle" });
  expect(attempts).toBe(3);
});

it.each([
  [200, "completed"],
  [403, "rate limit"],
] as const)(
  "uses a previously observed reset when a %i spends the last request without repeating the deadline",
  async (status, expected) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    const { request } = sandbox.account;
    let attempts = 0;
    sandbox.account.request = async (url, init) => {
      attempts++;
      const response = await request(url, init);
      const headers = new Headers(response.headers);

      if (url.includes("/branches/")) {
        // Another client can spend the reserve between the branch and tree reads.
        headers.set("x-ratelimit-remaining", "6");
        headers.set("x-ratelimit-reset", "900");

        return new Response(await response.arrayBuffer(), { headers });
      }

      headers.set("x-ratelimit-remaining", "0");

      return new Response(await response.arrayBuffer(), { status, headers });
    };
    const engine = sandbox.launchEngine(undefined, () => 0);
    const result = await engine.checkForUpdates().then(
      (check) => check.kind,
      (error: Error) => error.message
    );
    expect(result).toContain(expected);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      reason: "github",
      retryAt: 900_000,
    });
    expect(attempts).toBe(2);
  }
);

it("increases backoff when consecutive checks are limited after a successful branch lookup", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised });
  let now = 0;
  let attempts = 0;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    attempts++;

    if (url.includes("/git/trees/")) {
      return new Response(null, { status: 429 });
    }

    return request(url, init);
  };
  const engine = sandbox.launchEngine(undefined, () => now);
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
  now = minute;
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 3 * minute,
  });
  expect(attempts).toBe(4);
});

it("guards automatic revalidation after the last request but permits applying the known update and adding Skills", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  const { request } = sandbox.account;
  let attempts = 0;
  sandbox.account.request = async (url, init) => {
    attempts++;
    const response = await request(url, init);

    if (!url.includes("/git/trees/")) {
      return response;
    }

    const headers = new Headers(response.headers);
    headers.set("x-ratelimit-remaining", "0");
    headers.set("x-ratelimit-reset", "600");

    return new Response(await response.arrayBuffer(), { headers });
  };
  const engine = sandbox.launchEngine(undefined, () => 0);
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
  expect(attempts).toBe(2);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 600_000,
  });
  await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect((await engine.listLibrarySkills())[0]?.source.commitSha).toBe(
    commitSha
  );
  expect(await engine.previewSource(repository)).toMatchObject({ repository });
  expect(await engine.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
});

it("waits ten seconds after a manual network interruption and only retries explicitly after restart", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised });
  let now = 0;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) => {
    if (url.startsWith("https://raw.githubusercontent.com/")) {
      now = 5000;

      return Promise.reject(new Error("Offline"));
    }

    return request(url, init);
  };
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  sandbox.account.request = request;
  const requests = sandbox.github.branchRequests.length;
  now = 14_999;
  const reopened = sandbox.launchEngine(undefined, () => now);
  expect(await reopened.getUpdateCheckState()).toMatchObject({
    kind: "waiting",
    reason: "network",
    retryAt: 15_000,
  });
  expect(await reopened.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
  expect((await reopened.listLibrarySkills())[0]?.update?.kind).toBe(
    "available"
  );
  now++;
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
  expect(sandbox.github.branchRequests).toHaveLength(requests);
  const folder = join(sandbox.dataDir, "library", "pdf-tools");
  expect(await filesIn(folder)).toEqual(pdfToolsFiles);
  const results = await Promise.all([
    reopened.checkForUpdates(),
    reopened.checkForUpdates(),
  ]);
  expect(results[0]).toMatchObject({ kind: "completed", applied: 1 });
  expect(results[1]).toEqual(results[0]);
  // Only revalidate the pending download, without a second scan.
  expect(sandbox.github.branchRequests).toHaveLength(requests + 1);
  expect(await filesIn(folder)).toEqual(revised);
  expect(await reopened.getUpdateCheckState()).toEqual({
    kind: "waiting",
    reason: "cooldown",
    retryAt: 75_000,
    lastCheckedAt: 15_000,
  });
});
