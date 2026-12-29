import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { CoreEngine } from "./api";
import { filesIn } from "./testing/folder-files";
import {
  delayBranchResponse,
  disconnectGitHub,
  useCoreSandbox,
} from "./testing/core-sandbox";
import { pdfToolsFiles, skillMarkdown } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = { ...pdfToolsFiles, guide: "new" };
const hour = 3_600_000;
const minute = 60_000;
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
    expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
      kind: "skipped",
      reason: "waiting",
    });
    expect(await reopened.checkForUpdates()).toMatchObject({
      kind: "skipped",
      reason: "waiting",
    });
    expect(await reopened.getUpdateCheckState()).toEqual(wait);
    expect(sandbox.github.branchRequests).toHaveLength(requests);
    now = 65_000;
    expect(await reopened.getUpdateCheckState()).toEqual({
      kind: "idle",
      lastCheckedAt,
    });
    expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
      kind: "skipped",
      reason: "not-due",
    });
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
    expect(scheduledResult).toMatchObject(
      first === "scheduled" ? result : { kind: "skipped", reason: "joined" }
    );
    expect(repeated).toEqual(result);
    // A fresh scan already resolved the revision for automatic download.
    expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(revised);
    now += 6 * hour - 1;
    expect(await engine.checkForUpdatesIfDue()).toMatchObject({
      kind: "skipped",
      reason: "not-due",
    });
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
    if (now === minute && url.includes("acme/second/branches/")) {
      return Promise.reject(new Error("Offline"));
    }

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
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
  now = 6 * hour - 1;
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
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
  "offers Try again when the %s response stream breaks after the headers",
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
  expect(await checking).toMatchObject({ kind: "skipped", reason: "not-due" });
});

it("keeps the scheduled retry independent when a manual retry also fails", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  const { request } = sandbox.account;
  let attempts = 0;
  sandbox.account.request = (url, init) => {
    attempts++;

    if (now < 15 * minute) {
      return Promise.reject(new Error("Offline"));
    }

    return request(url, init);
  };
  const engine = sandbox.launchEngine(undefined, () => now);
  await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(
    /internet connection/
  );
  now = 9999;
  expect(await engine.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
  now++;
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  const reopened = sandbox.launchEngine(undefined, () => now);
  expect(await reopened.getUpdateCheckState()).toMatchObject({
    reason: "network",
    retryAt: 20_000,
  });
  now = 15 * minute - 1;
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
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
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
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
  expect(await scheduled).toMatchObject({ kind: "skipped", reason: "joined" });
  expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
});

it("retries a failed check after 15 minutes and resumes Daily after success", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  let now = 0;
  let offline = false;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) => {
    if (offline) {
      return Promise.reject(new Error("Offline"));
    }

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
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
  now++;
  expect((await engine.checkForUpdatesIfDue()).kind).toBe("completed");
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
  now += 15 * minute;
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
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
  expect(await engine.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
  limited = false;
  sandbox.github.publish(repository, { files: revised });
  await engine.checkForUpdates();
  expect((await engine.listLibrarySkills())[0]?.update?.kind).toBe("available");
});
