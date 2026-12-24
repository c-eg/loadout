import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { CoreEngine } from "./api";
import { filesIn, linkFolder, removePath } from "./testing/folder-files";
import {
  delayBranchResponse,
  disconnectGitHub,
  previewOnlySkill,
  useCoreSandbox,
} from "./testing/core-sandbox";
import { gate } from "./testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  skillMarkdown,
} from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = { ...pdfToolsFiles, guide: "new" };
const hour = 3_600_000;
const minute = 60_000;

it("reports a rate limit even when a sibling automatic download fails first", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised });
  const { request } = sandbox.account;
  let files = 0;
  sandbox.account.request = async (url, init) => {
    if (!url.startsWith("https://raw.githubusercontent.com/"))
      return request(url, init);
    if (++files === 1) return new Response(null, { status: 404 });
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
    if (++attempts > 1) return request(url, init);
    return new Response(null, {
      status: 403,
      headers: {
        "Retry-After": "30",
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": "90",
      },
    });
  };
  const launch = () => sandbox.launchEngine(undefined, () => now);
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
  expect(await startup).toEqual({ kind: "skipped" });
  expect(await reopened.checkForUpdates()).toEqual({ kind: "skipped" });
  now++;
  expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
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
    if (attempts === 1)
      return Response.json(
        { message: "You have exceeded a secondary rate limit." },
        { status: 403 }
      );
    if (attempts === 2)
      return new Response(null, {
        status: 429,
        headers: {
          "Retry-After": "bad",
          "X-RateLimit-Remaining": "6",
          "X-RateLimit-Reset": "800",
        },
      });
    return Response.json(
      { message: "Resource not accessible by integration" },
      {
        status: 403,
        headers: { "X-RateLimit-Remaining": "3", "X-RateLimit-Reset": "800" },
      }
    );
  };
  const launch = () => sandbox.launchEngine(undefined, () => now);
  await expect(launch().checkForUpdates()).rejects.toThrow(/rate limit/);
  now = 59_999;
  const engine = launch();
  expect(await engine.checkForUpdates()).toEqual({ kind: "skipped" });
  now++;
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 180_000,
  });
  now = 179_999;
  expect(await engine.checkForUpdates()).toEqual({ kind: "skipped" });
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
    if (url.includes("/git/trees/")) return new Response(null, { status: 429 });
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
    if (!url.includes("/git/trees/")) return response;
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
  expect(await engine.checkForUpdates()).toEqual({ kind: "skipped" });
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
  expect(await reopened.checkForUpdates()).toEqual({ kind: "skipped" });
  expect((await reopened.listLibrarySkills())[0]?.update?.kind).toBe(
    "available"
  );
  now++;
  expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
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

const triggers = ["manual", "scheduled"] as const;

function startCheck(engine: CoreEngine, trigger: (typeof triggers)[number]) {
  return trigger === "manual"
    ? engine.checkForUpdates()
    : engine.checkForUpdatesIfDue();
}

it.each([
  { retry: true, cooldownUntil: 60_000 },
  { retry: false, cooldownUntil: 100 * hour },
])(
  "ignores an invalid success cooldown in saved history (%j)",
  async (record) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await writeFile(
      join(sandbox.dataDir, "update-history.json"),
      JSON.stringify({
        lastCheckedAt: 0,
        revisions: [],
        ...record,
      })
    );
    const reopened = sandbox.launchEngine(undefined, () => 30_000);
    expect(await reopened.getUpdateCheckState()).toEqual({ kind: "idle" });
    expect(await reopened.checkForUpdates()).toMatchObject({
      kind: "completed",
    });
  }
);

it("still knows when a check last finished after a later one fails, across a restart", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  let offline = false;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) =>
    offline ? Promise.reject(new Error("Offline")) : request(url, init);
  const engine = sandbox.launchEngine(undefined, () => now);
  expect(await engine.getUpdateCheckState()).not.toHaveProperty(
    "lastCheckedAt"
  );
  now = 5_000;
  await engine.checkForUpdates();
  offline = true;
  now += 24 * hour;
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(
    /internet connection/
  );
  expect(await engine.getUpdateCheckState()).toMatchObject({
    lastCheckedAt: 5_000,
  });
  now += hour;
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  const reopened = sandbox.launchEngine(undefined, () => now);
  expect(await reopened.getUpdateCheckState()).toMatchObject({
    lastCheckedAt: 5_000,
  });
  offline = false;
  now += hour;
  await reopened.checkForUpdates();
  expect(await reopened.getUpdateCheckState()).toMatchObject({
    lastCheckedAt: now,
  });
});

it.each(triggers)(
  "waits a minute from %s completion across a restart without repeating requests",
  async (first) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    let now = 0;
    const branch = delayBranchResponse(sandbox);
    const engine = sandbox.launchEngine(undefined, () => now);
    const checking = startCheck(engine, first);
    await branch.started;
    now = 5_000;
    branch.release();
    await checking;
    const requests = sandbox.github.branchRequests.length;
    const lastCheckedAt = 5_000;
    const wait = {
      kind: "waiting",
      reason: "cooldown",
      retryAt: 65_000,
      lastCheckedAt,
    };
    expect(await engine.getUpdateCheckState()).toEqual(wait);

    now = 35_000;
    const reopened = sandbox.launchEngine(undefined, () => now);
    expect(await reopened.getUpdateCheckState()).toEqual(wait);
    now = 64_999;
    expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
    expect(await reopened.checkForUpdates()).toEqual({ kind: "skipped" });
    expect(await reopened.getUpdateCheckState()).toEqual(wait);
    expect(sandbox.github.branchRequests).toHaveLength(requests);
    now = 65_000;
    expect(await reopened.getUpdateCheckState()).toEqual({
      kind: "idle",
      lastCheckedAt,
    });
    expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
    expect(await reopened.checkForUpdates()).toMatchObject({
      kind: "completed",
    });
    expect(sandbox.github.branchRequests).toHaveLength(requests + 1);
  }
);

it.each(triggers)(
  "scans and auto-applies once when %s starts first and both triggers repeat",
  async (first) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    const initial = sandbox.github.branchRequests.length;
    const branch = delayBranchResponse(sandbox);
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    await engine.setUpdateSettings({ frequency: "6h", autoApplyUpdates: true });
    const checking = startCheck(engine, first);
    await branch.started;
    const manual = engine.checkForUpdates();
    const duplicate = engine.checkForUpdates();
    const scheduled = engine.checkForUpdatesIfDue();
    now = minute;
    branch.release();
    const [original, result, repeated, scheduledResult] = await Promise.all([
      checking,
      manual,
      duplicate,
      scheduled,
    ]);
    expect(result).toMatchObject({
      kind: "completed",
      checked: 1,
      applied: 1,
      available: 0,
      unavailable: 0,
    });
    expect(original).toEqual(result);
    expect(scheduledResult).toEqual(
      first === "scheduled" ? result : { kind: "skipped" }
    );
    expect(repeated).toEqual(result);
    // A fresh scan already resolved the revision for automatic download.
    expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(revised);
    now += 6 * hour - 1;
    expect(await engine.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
    now++;
    expect((await engine.checkForUpdatesIfDue()).kind).toBe("completed");
    expect(sandbox.github.branchRequests).toHaveLength(initial + 2);
  }
);

it("saves partial progress without changing the six-hour schedule after a manual failure", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  await sandbox.installSkill(
    "acme/second",
    { "SKILL.md": skillMarkdown("name: slides\ndescription: Slides.") },
    []
  );
  let now = 0;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) => {
    if (now === minute && url.includes("acme/second/branches/"))
      return Promise.reject(new Error("Offline"));
    return request(url, init);
  };
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.setUpdateSettings({ frequency: "6h", autoApplyUpdates: true });
  await engine.checkForUpdates();
  sandbox.github.publish(repository, { files: revised });
  now = minute;
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  const requests = sandbox.github.branchRequests.length;
  now += 15 * minute;
  const reopened = sandbox.launchEngine(undefined, () => now);
  expect(await reopened.getUpdateCheckState()).toMatchObject({
    kind: "idle",
    interruption: { reason: "network", checked: 1, total: 2, retryAt: 70_000 },
  });
  expect((await reopened.listLibrarySkills())[0]?.update?.kind).toBe(
    "available"
  );
  expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  now = 6 * hour - 1;
  expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  expect(sandbox.github.branchRequests).toHaveLength(requests);
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
  now++;
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "completed",
    applied: 1,
  });
});

it.each(["branch", "file"])(
  "offers Retry when the %s response stream breaks after the headers",
  async (body) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (
        body === "branch"
          ? url.includes("/branches/")
          : url.startsWith("https://raw.githubusercontent.com/")
      ) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("terminated"));
            },
          })
        );
      }
      return request(url, init);
    };
    const engine = sandbox.launchEngine(undefined, () => 0);
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: true,
    });
    await expect(engine.checkForUpdates()).rejects.toThrow(
      /internet connection/
    );
    expect(await engine.getUpdateCheckState()).toMatchObject({
      kind: "waiting",
      reason: "network",
      retryAt: 10_000,
    });
  }
);

it("keeps an explicit retry visible while checking whether a schedule is due at startup", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const reconnect = disconnectGitHub(sandbox);
  const engine = sandbox.launchEngine(undefined, () => 0);
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  reconnect();
  const reopened = sandbox.launchEngine(undefined, () => 10_000);
  const checking = reopened.checkForUpdatesIfDue();
  expect(await reopened.getUpdateCheckState()).toMatchObject({
    interruption: { manual: true, reason: "network" },
  });
  expect(await checking).toEqual({ kind: "skipped" });
});

it("keeps the scheduled retry independent when a manual retry also fails", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  const { request } = sandbox.account;
  let attempts = 0;
  sandbox.account.request = (url, init) => {
    attempts++;
    if (now < 15 * minute) return Promise.reject(new Error("Offline"));
    return request(url, init);
  };
  const engine = sandbox.launchEngine(undefined, () => now);
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(
    /internet connection/
  );
  now = 9999;
  expect(await engine.checkForUpdates()).toEqual({ kind: "skipped" });
  now++;
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  const reopened = sandbox.launchEngine(undefined, () => now);
  expect(await reopened.getUpdateCheckState()).toMatchObject({
    reason: "network",
    retryAt: 20_000,
  });
  now = 15 * minute - 1;
  expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  expect(attempts).toBe(2);
  now++;
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "completed",
  });
});

it("shares a scheduled failure with manual callers and releases the check for the next retry", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised });
  let now = 0;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) =>
    now === 0 && url.includes("/git/trees/")
      ? Promise.resolve(new Response(null, { status: 503 }))
      : request(url, init);
  const branch = delayBranchResponse(sandbox);
  const initial = sandbox.github.branchRequests.length;
  const engine = sandbox.launchEngine(undefined, () => now);
  const scheduled = engine.checkForUpdatesIfDue();
  await branch.started;
  const manual = engine.checkForUpdates();
  const duplicate = engine.checkForUpdates();
  branch.release();
  await Promise.all(
    [scheduled, manual, duplicate].map(async (check) => {
      await expect(check).rejects.toThrow(/503/);
    })
  );
  expect(await engine.getUpdateCheckState()).toEqual({ kind: "idle" });
  expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
  expect((await engine.listLibrarySkills())[0]?.update).toBeUndefined();
  now = 15 * minute - 1;
  expect(await engine.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  now++;
  expect((await engine.checkForUpdatesIfDue()).kind).toBe("completed");
  expect(sandbox.github.branchRequests).toHaveLength(initial + 2);
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
});

it("honours a simultaneous manual request when a scheduled trigger is disabled", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const engine = sandbox.launchEngine();
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: false,
  });
  const initial = sandbox.github.branchRequests.length;
  const scheduled = engine.checkForUpdatesIfDue();
  expect(await engine.checkForUpdates()).toMatchObject({
    kind: "completed",
    checked: 1,
    applied: 0,
    available: 0,
    unavailable: 0,
  });
  expect(await scheduled).toEqual({ kind: "skipped" });
  expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
});

it("only calls the Library up to date while a check covers every Skill in it", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  const launch = () => sandbox.launchEngine(undefined, () => now);
  const upToDate = async (engine = launch()) =>
    !!(await engine.getLibraryOverview()).upToDate;
  expect(await upToDate()).toBe(false);
  const engine = launch();
  await engine.checkForUpdates();
  expect(await upToDate(engine)).toBe(true);
  expect(await upToDate()).toBe(true);

  // Nobody has checked the new one yet.
  const slides = {
    "SKILL.md": skillMarkdown("name: slides\ndescription: Make slides."),
  };
  await sandbox.installSkill("acme/slides", slides, []);
  expect(await upToDate(engine)).toBe(false);
  expect(await upToDate()).toBe(false);
  now += minute;
  const reopened = launch();
  await reopened.checkForUpdates();
  expect(await upToDate(reopened)).toBe(true);

  // Installing exactly what a check found keeps that true, even later.
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  now += minute;
  await reopened.checkForUpdates();
  expect(await upToDate(reopened)).toBe(false);
  await reopened.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect(await upToDate(reopened)).toBe(true);
  expect(await upToDate()).toBe(true);

  // The same revision can be out of date by the time it is added again.
  const { source } = await previewOnlySkill(reopened, "acme/slides");
  await reopened.removeSkillFromLibrary("slides");
  expect(await upToDate(reopened)).toBe(true);
  const newerSlides = { ...slides, "new.md": "new" };
  const newer = sandbox.github.publish("acme/slides", { files: newerSlides });
  await reopened.installSkills([{ source, targetIds: [] }]);
  expect(await upToDate(reopened)).toBe(false);
  expect(await upToDate()).toBe(false);
  now += minute;
  await reopened.checkForUpdates();
  await reopened.updateSkills([
    { skillName: "slides", commitSha: newer.commitSha },
  ]);
  expect(await upToDate(reopened)).toBe(true);

  // A check that fails, or can't reach any of them, leaves nobody sure.
  sandbox.github.publish(repository, { files: revised, private: true });
  sandbox.github.publish("acme/slides", { files: newerSlides, private: true });
  now += minute;
  await reopened.checkForUpdates();
  expect(await upToDate(reopened)).toBe(false);
  expect(await upToDate()).toBe(false);
  sandbox.github.publish(repository, { files: revised });
  sandbox.github.publish("acme/slides", { files: newerSlides });
  now += minute;
  await reopened.checkForUpdates();
  expect(await upToDate(reopened)).toBe(true);
  const reconnect = disconnectGitHub(sandbox);
  now += minute;
  const offline = launch();
  expect(await upToDate(offline)).toBe(true);
  await expect(offline.checkForUpdates()).rejects.toThrow(/connection/);
  reconnect();
  expect(await upToDate(offline)).toBe(false);
  expect(await upToDate()).toBe(false);
});

it.each([
  // Trying again looks at it again.
  { problem: "was interrupted", update: "available" },
  { problem: "is still running", update: undefined },
  { problem: "couldn't be saved", update: undefined },
])(
  "never counts a Skill as checked once it is added again, if the check $problem",
  async ({ problem, update }) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", namedSkillFiles("slides"), []);
    // The other Skill's Source answers last.
    const reached = gate();
    const answer = gate();
    let offline = problem === "was interrupted";
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (!url.includes("acme/slides/branches/")) return request(url, init);
      if (offline) throw new Error("Offline");
      reached.release();
      await answer.waiting;
      return request(url, init);
    };
    let now = 0;
    const launch = () => sandbox.launchEngine(undefined, () => now);
    const engine = launch();
    const { source } = await previewOnlySkill(engine, repository);
    const history = join(sandbox.dataDir, "update-history.json");
    const addAgain = async () => {
      await engine.removeSkillFromLibrary("pdf-tools");
      sandbox.github.publish(repository, { files: revised });
      await engine.installSkills([{ source, targetIds: [] }]);
    };
    const check = engine.checkForUpdates().then(
      () => "finished",
      () => "interrupted"
    );
    if (problem === "is still running") {
      await reached.waiting;
      await addAgain();
    }
    answer.release();
    expect(await check).toBe(offline ? "interrupted" : "finished");
    if (problem !== "is still running") {
      const saved = await readFile(history, "utf8");
      await addAgain();
      if (problem === "couldn't be saved") await writeFile(history, saved);
    }
    if (offline) {
      offline = false;
      now += minute;
      await engine.checkForUpdates();
    }
    for (const current of [engine, launch()]) {
      const overview = await current.getLibraryOverview();
      expect(overview).not.toHaveProperty("upToDate");
      expect(overview.skills[0]?.update?.kind).toBe(update);
    }
  }
);

it("goes by a check that has answered since, if an update found its Source missing", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  const reached = gate();
  const answer = gate();
  let missing = false;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (!missing || !url.includes("/branches/")) return request(url, init);
    missing = false;
    reached.release();
    await answer.waiting;
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  let now = 0;
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.checkForUpdates();
  missing = true;
  const updating = engine
    .updateSkills([{ skillName: "pdf-tools", commitSha }])
    .then(
      () => "updated",
      () => "failed"
    );
  await reached.waiting;
  now += 24 * hour;
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({ available: 1 });
  answer.release();
  expect(await updating).toBe("failed");
  expect((await engine.listLibrarySkills())[0]?.update).toMatchObject({
    kind: "available",
    commitSha,
  });
});

it("keeps warnings across restart but retries when every Source was unavailable", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised, private: true });
  let now = 0;
  expect(
    await sandbox.launchEngine(undefined, () => now).checkForUpdatesIfDue()
  ).toMatchObject({
    kind: "completed",
    checked: 0,
    unavailable: 1,
    available: 0,
    applied: 0,
    skills: [
      {
        name: "pdf-tools",
        unavailableReason: expect.stringMatching(/repository/i),
      },
    ],
  });
  now += minute;
  const reopened = sandbox.launchEngine(undefined, () => now);
  expect((await reopened.listLibrarySkills())[0]?.update?.kind).toBe(
    "unavailable"
  );
  expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  sandbox.github.publish(repository, { files: revised });
  now = 15 * minute;
  expect((await reopened.checkForUpdatesIfDue()).kind).toBe("completed");
  expect((await reopened.listLibrarySkills())[0]?.update?.kind).toBe(
    "available"
  );
});

it("retries a failed check after 15 minutes and resumes Daily after success", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  let offline = false;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) => {
    if (offline) return Promise.reject(new Error("Offline"));
    return request(url, init);
  };
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.checkForUpdatesIfDue();
  now += 24 * hour;
  offline = true;
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(
    /internet connection/
  );
  offline = false;
  sandbox.github.publish(repository, { files: revised });
  now += 15 * minute - 1;
  expect(await engine.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  now++;
  expect((await engine.checkForUpdatesIfDue()).kind).toBe("completed");
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
  now += 15 * minute;
  expect(await engine.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
});

it.each(["contains", "inside", "same"] as const)(
  "protects the profile when a linked Skills Folder overlaps it (%s) during a rate limit",
  async (relation) => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const folder = sandbox.skillsFolderOf("cursor");
    const location = {
      contains: sandbox.rootDir,
      inside: join(sandbox.dataDir, "library"),
      same: sandbox.dataDir,
    };
    await linkFolder(location[relation], folder);
    try {
      const before = await filesIn(sandbox.dataDir);
      sandbox.github.simulateRateLimit();
      const engine = sandbox.launchEngine();
      await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
      expect(await engine.getUpdateCheckState()).toMatchObject({
        reason: "github",
      });
      await engine.recordCheckAlerts("failure", []);
      await expect(
        engine.setWindowSettings({
          startWithWindows: true,
          minimiseToTray: false,
          closeToTray: false,
        })
      ).rejects.toThrow(/overlaps.*data folder/);
      expect(await filesIn(sandbox.dataDir)).toEqual(before);
    } finally {
      await removePath(folder);
    }
  }
);

it("doesn't write settings or history into a Skills Folder linked to Loadout's data folder", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const engine = sandbox.launchEngine();
  const folder = sandbox.skillsFolderOf("cursor");
  await linkFolder(sandbox.dataDir, folder);
  const before = await filesIn(folder);
  await engine.checkForUpdatesIfDue();
  expect(await filesIn(folder)).toEqual(before);
  const settings = { frequency: "manual", autoApplyUpdates: false } as const;
  await expect(engine.setUpdateSettings(settings)).rejects.toThrow(
    /overlaps.*data folder/
  );
  expect(await filesIn(folder)).toEqual(before);
  await removePath(folder);
  await engine.setUpdateSettings(settings);
  expect(await sandbox.launchEngine().getUpdateSettings()).toEqual(settings);
});

it("auto-applies unrelated updates and remembers a renamed Skill's warning across restarts", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  await sandbox.installSkill(
    "acme/other",
    {
      "SKILL.md": skillMarkdown("name: other\ndescription: Original."),
    },
    []
  );
  sandbox.github.publish("acme/other", {
    files: {
      "SKILL.md": skillMarkdown("name: renamed\ndescription: Changed name."),
    },
  });
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  const engine = sandbox.launchEngine();
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({
    kind: "completed",
    checked: 1,
    applied: 1,
    available: 0,
    unavailable: 1,
    skills: expect.arrayContaining([
      expect.objectContaining({
        name: "other",
        unavailableReason: expect.stringMatching(/renamed/),
      }),
    ]),
  });
  expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
    {
      name: "other",
      description: "Original.",
      update: { kind: "unavailable", reason: expect.stringMatching(/renamed/) },
    },
    { name: "pdf-tools", source: { commitSha } },
  ]);
});

it("doesn't repeat a failed scheduled request on every focus or timer tick", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  let limited = true;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) =>
    limited
      ? Promise.resolve(new Response(null, { status: 429 }))
      : request(url, init);
  const engine = sandbox.launchEngine(undefined, () => now);
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(/rate limit/);
  now += 60_000;
  expect(await engine.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  limited = false;
  sandbox.github.publish(repository, { files: revised });
  await engine.checkForUpdates();
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
});

it("retries an interrupted auto-apply download without waiting a day", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  sandbox.github.publish(repository, { files: revised });
  let now = 0;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) =>
    now === 0 && url.startsWith("https://raw.githubusercontent.com/")
      ? Promise.resolve(new Response(null, { status: 503 }))
      : request(url, init);
  const engine = sandbox.launchEngine(undefined, () => now);
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(/503/);
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
  now = 15 * minute;
  await engine.checkForUpdatesIfDue();
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    revised
  );
});

it("honors turning off auto-apply while an update is downloading", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (url.startsWith("https://raw.githubusercontent.com/")) {
      await engine.setUpdateSettings({
        frequency: "daily",
        autoApplyUpdates: false,
      });
    }
    return request(url, init);
  };
  const engine = sandbox.launchEngine();
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({
    kind: "completed",
    checked: 1,
    applied: 0,
    available: 1,
    unavailable: 0,
    skills: [{ availableCommitSha: commitSha }],
  });
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
});

it("auto-applies to the Library and Synced copies, keeping local edits flagged as Modified", async () => {
  await sandbox.enableTargets("cursor", "claude-code");
  await sandbox.installSkill(repository, pdfToolsFiles, [
    "cursor",
    "claude-code",
  ]);
  const edited = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
    notes: "mine",
  });
  const engine = sandbox.launchEngine();
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  await engine.checkForUpdatesIfDue();
  const [skill] = await sandbox.launchEngine().listLibrarySkills();
  expect(skill).toMatchObject({
    source: { commitSha },
    activeTargets: [
      { id: "claude-code", copy: "synced" },
      { id: "cursor", copy: "modified" },
    ],
  });
  expect(skill?.update).toBeUndefined();
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    revised
  );
  expect(
    await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
  ).toEqual(revised);
  expect(await filesIn(edited)).toEqual({ ...pdfToolsFiles, notes: "mine" });
});

it("only checks on request in Manual and catches up a disabled Target offline after auto-apply", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
  await sandbox
    .launchEngine()
    .setUpdateSettings({ frequency: "manual", autoApplyUpdates: true });
  const engine = sandbox.launchEngine();
  await engine.setTargetEnabled("cursor", false);
  sandbox.github.publish(repository, { files: revised });
  const requests = sandbox.github.branchRequests.length;
  await engine.checkForUpdatesIfDue();
  expect(sandbox.github.branchRequests).toHaveLength(requests);
  await engine.checkForUpdates();
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    revised
  );
  expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
  await sandbox.github.close();
  await sandbox.launchEngine().setTargetEnabled("cursor", true);
  expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
    revised
  );
});

it("keeps a manual check fresh and its update actionable after a restart", async () => {
  const installed = await sandbox.installSkill(repository, pdfToolsFiles, []);
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  await sandbox.launchEngine(undefined, () => 0).checkForUpdates();
  const requests = sandbox.github.branchRequests.length;
  const reopened = sandbox.launchEngine(undefined, () => 30_000);
  await reopened.checkForUpdatesIfDue();
  expect(sandbox.github.branchRequests).toHaveLength(requests);
  expect((await reopened.listLibrarySkills())[0]?.update).toMatchObject({
    kind: "available",
    commitSha,
  });
  await reopened.openSkillChanges("pdf-tools", commitSha);
  expect(sandbox.openedUrls).toEqual([
    `https://github.com/acme/tools/compare/${installed.source.commitSha}...${commitSha}`,
  ]);
  await reopened.updateSkills([{ skillName: "pdf-tools", commitSha }]);
  expect(await reopened.checkForUpdates()).toEqual({ kind: "skipped" });
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    revised
  );
  expect(
    (await sandbox.launchEngine().listLibrarySkills())[0]?.update
  ).toBeUndefined();
});

it.each([
  "{",
  "null",
  '{"frequency":"often","autoApplyUpdates":true}',
  '{"frequency":"daily","autoApplyUpdates":"yes"}',
])(
  "recovers from damaged settings (%s) without silently applying updates",
  async (corrupt) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    await writeFile(join(sandbox.dataDir, "update-settings.json"), corrupt);
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe(
      "available"
    );
    expect(await engine.getUpdateSettings()).toEqual({
      frequency: "daily",
      autoApplyUpdates: false,
    });
    const choice = { frequency: "manual", autoApplyUpdates: false } as const;
    await engine.setUpdateSettings(choice);
    expect(await sandbox.launchEngine().getUpdateSettings()).toEqual(choice);
  }
);

it("keeps invalid or absent Windows preferences off and preserves valid independent choices", async () => {
  const path = join(sandbox.dataDir, "window-settings.json");
  const off = {
    startWithWindows: false,
    minimiseToTray: false,
    closeToTray: false,
  };
  await sandbox.launchEngine().setWindowSettings(off);
  await writeFile(path, "{");
  expect(await sandbox.launchEngine().getWindowSettings()).toEqual(off);
  await writeFile(
    path,
    JSON.stringify({ startWithWindows: "true", closeToTray: true })
  );
  expect(await sandbox.launchEngine().getWindowSettings()).toEqual({
    ...off,
    closeToTray: true,
  });
});

it("defaults to daily checks without auto-apply and remembers both choices across restarts", async () => {
  const engine = sandbox.launchEngine();
  expect(await engine.getUpdateSettings()).toEqual({
    frequency: "daily",
    autoApplyUpdates: false,
  });
  await engine.setUpdateSettings({ frequency: "6h", autoApplyUpdates: true });
  expect(await sandbox.launchEngine().getUpdateSettings()).toEqual({
    frequency: "6h",
    autoApplyUpdates: true,
  });
});

it.each([
  ["daily", 24],
  ["6h", 6],
] as const)(
  "checks once at the %s boundary even when focus, wake and timer coincide",
  async (frequency, hours) => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    await engine.setUpdateSettings({ frequency, autoApplyUpdates: false });
    await engine.checkForUpdates();
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    const initial = sandbox.github.branchRequests.length;
    now = hours * hour - 1;
    await engine.checkForUpdatesIfDue();
    expect(sandbox.github.branchRequests).toHaveLength(initial);
    now++;
    await Promise.all([
      engine.checkForUpdatesIfDue(),
      engine.checkForUpdatesIfDue(),
      engine.checkForUpdatesIfDue(),
    ]);
    expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
    expect((await engine.listLibrarySkills())[0]?.update).toMatchObject({
      kind: "available",
      commitSha,
    });
  }
);
