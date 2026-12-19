import { lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  delayBranchResponse,
  installTwoBranches,
  previewOnlySkill,
  publishChangedFolder,
  useCoreSandbox,
} from "./testing/core-sandbox";
import { withAllowance } from "./testing/fake-github-account";
import { removePath } from "./testing/folder-files";
import { gate } from "./testing/gate";
import { namedSkillFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

it("saves each new reset learned while previewing and installing a Skill during a reserve wait", async () => {
  const repository = "acme/tools";
  await sandbox.installSkill(repository, namedSkillFiles("alpha"), []);
  sandbox.github.publish(repository, {
    files: { ...namedSkillFiles("alpha"), guide: "new" },
  });
  sandbox.github.publish("acme/beta", { files: namedSkillFiles("beta") });
  let reset = 0;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);
    if (reset) return withAllowance(response, 4, reset);
    return new Response(await response.arrayBuffer(), {
      headers: { "X-RateLimit-Remaining": "5" },
    });
  };
  const launch = () => sandbox.launchEngine(undefined, () => 0);
  await expect(launch().checkForUpdates()).rejects.toThrow(/reserve/i);

  const branch = delayBranchResponse(sandbox);
  const engine = launch();
  reset = 900;
  const preview = previewOnlySkill(engine, "acme/beta");
  await branch.started;
  try {
    // The repository response counts immediately, but the preview is still
    // waiting for its branch. Library reads can proceed before the save.
    await engine.listTargets();
    expect(await engine.getUpdateCheckState()).toMatchObject({
      retryAt: 900_000,
    });
    expect(await launch().getUpdateCheckState()).toMatchObject({
      retryAt: 60_000,
    });
  } finally {
    branch.release();
  }
  const { source } = await preview;
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "reserve",
    retryAt: 900_000,
  });
  reset = 1200;
  await engine.installSkills([{ source, targetIds: [] }]);
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "reserve",
    retryAt: 1_200_000,
  });
});

it("retains the latest GitHub wait after a scheduled check, an individual lookup and applying a known update", async () => {
  const repository = "acme/alpha";
  await sandbox.installSkill(repository, namedSkillFiles("alpha"), []);
  const { commitSha } = sandbox.github.publish(repository, {
    files: { ...namedSkillFiles("alpha"), guide: "new" },
  });
  let reset = 120;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);
    return url.includes("/git/trees/")
      ? withAllowance(response, 0, reset)
      : response;
  };
  const launch = () => sandbox.launchEngine(undefined, () => 0);
  expect(await launch().checkForUpdatesIfDue()).toMatchObject({ available: 1 });
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 120_000,
  });
  reset = 240;
  expect(await launch().checkSkillForUpdate("alpha")).toBe(true);
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 240_000,
  });
  reset = 360;
  await launch().updateSkills([{ skillName: "alpha", commitSha }]);
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 360_000,
  });
});

it("reports an install failure before a sibling finishes and saves both GitHub waits", async () => {
  const repository = "acme/alpha";
  sandbox.github.publish(repository, {
    files: { ...namedSkillFiles("alpha"), guide: "new" },
  });
  const { source } = await previewOnlySkill(sandbox.launchEngine(), repository);
  const { request } = sandbox.account;
  const started = gate();
  const held = gate();
  sandbox.account.request = async (url, init) => {
    if (!url.startsWith("https://raw.githubusercontent.com/"))
      return withAllowance(await request(url, init), 0, 60);
    if (url.endsWith("/guide")) {
      await started.waiting;
      return new Response(null, { status: 503 });
    }
    started.release();
    await held.waiting;
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": "90" },
    });
  };
  const launch = () => sandbox.launchEngine(undefined, () => 0);
  try {
    await expect(
      launch().installSkills([{ source, targetIds: [] }])
    ).rejects.toThrow(/503/);
    const failed = launch();
    expect(await failed.getUpdateCheckState()).toMatchObject({
      reason: "github",
      retryAt: 60_000,
    });
    expect(await failed.listLibrarySkills()).toEqual([]);
  } finally {
    held.release();
  }
  await expect
    .poll(() => launch().getUpdateCheckState())
    .toMatchObject({
      reason: "github",
      retryAt: 90_000,
    });
  expect(await launch().listLibrarySkills()).toEqual([]);
  await expect(
    lstat(join(sandbox.dataDir, "library", "alpha"))
  ).rejects.toMatchObject({
    code: "ENOENT",
  });
});

it("retries an unwritable allowance on the next operation even when it makes no requests", async () => {
  const cache = join(sandbox.dataDir, "github-allowance.json");
  await mkdir(cache, { recursive: true });
  sandbox.github.simulateRateLimit(90);
  const launch = () => sandbox.launchEngine(undefined, () => 0);
  const engine = launch();
  await expect(engine.previewSource("acme/alpha")).rejects.toThrow(
    /rate limit/
  );
  await removePath(cache);
  expect(await engine.checkForUpdates()).toEqual({ kind: "skipped" });
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 90_000,
  });
});

it("respects a shorter explicit GitHub retry delay when exhausted without a reset", async () => {
  await sandbox.installSkill("acme/tools", namedSkillFiles("alpha"), []);
  let now = 0;
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) =>
    now
      ? request(url, init)
      : Promise.resolve(
          new Response(null, {
            status: 403,
            headers: {
              "X-RateLimit-Remaining": "0",
              "Retry-After": "30",
            },
          })
        );
  const engine = sandbox.launchEngine(undefined, () => now);
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 30_000,
  });
  now = 30_000;
  expect(await engine.checkForUpdates()).toMatchObject({ kind: "completed" });
});

async function installChangedSkills(names: string[], targets: "cursor"[] = []) {
  for (const name of names) {
    await sandbox.installSkill("acme/" + name, namedSkillFiles(name), targets);
    sandbox.github.publish("acme/" + name, {
      files: { ...namedSkillFiles(name), guide: "new" },
    });
  }
}

it.each(["withdrawn", "superseded"])(
  "revalidates a %s automatic update before resuming its download",
  async (change) => {
    const initial = await sandbox.installSkill(
      "acme/alpha",
      namedSkillFiles("alpha"),
      []
    );
    sandbox.github.publish("acme/alpha", {
      files: { ...namedSkillFiles("alpha"), guide: "withdrawn" },
    });
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (url.includes("raw.githubusercontent.com")) throw new Error("Offline");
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
    sandbox.account.request = request;
    const current = sandbox.github.publish("acme/alpha", {
      files:
        change === "withdrawn"
          ? namedSkillFiles("alpha")
          : { ...namedSkillFiles("alpha"), guide: "latest" },
    });
    const restarted = sandbox.launchEngine(undefined, () => 10_000);
    expect(await restarted.checkForUpdates()).toMatchObject({
      checked: 1,
      applied: change === "withdrawn" ? 0 : 1,
      available: 0,
    });
    expect((await restarted.listLibrarySkills())[0]?.source.commitSha).toBe(
      change === "withdrawn" ? initial.source.commitSha : current.commitSha
    );
  }
);

it("preserves completed Skills when GitHub returns 503 during a later tree lookup", async () => {
  for (const name of ["alpha", "beta"])
    await sandbox.installSkill("acme/" + name, namedSkillFiles(name), []);
  sandbox.github.publish("acme/beta", {
    files: { ...namedSkillFiles("beta"), guide: "new" },
  });
  const { request } = sandbox.account;
  sandbox.account.request = (url, init) =>
    url.includes("/git/trees/")
      ? Promise.resolve(new Response(null, { status: 503 }))
      : request(url, init);
  await expect(
    sandbox.launchEngine(undefined, () => 0).checkForUpdates()
  ).rejects.toThrow(/503/);
  sandbox.account.request = request;
  const before = sandbox.github.branchRequests.length;
  const restarted = sandbox.launchEngine(undefined, () => 10_000);
  expect(await restarted.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 1, total: 2, manual: true },
  });
  expect(await restarted.checkForUpdates()).toMatchObject({
    checked: 2,
    available: 1,
  });
  expect(sandbox.github.branchRequests).toHaveLength(before + 1);
});

it("honours a manual Update and disabling automatic updates while a retry is waiting", async () => {
  let now = 0;
  await installChangedSkills(["alpha", "beta"]);
  const { request } = sandbox.account;
  let offline = true;
  sandbox.account.request = async (url, init) => {
    if (offline && url.includes("raw.githubusercontent.com"))
      throw new Error("Offline");
    return request(url, init);
  };
  const launch = () => sandbox.launchEngine(undefined, () => now);
  const engine = launch();
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  offline = false;
  const update = (await engine.listLibrarySkills())[0]?.update;
  if (update?.kind !== "available")
    throw new Error("Expected an update for alpha");
  await engine.updateSkills([
    { skillName: "alpha", commitSha: update.commitSha },
  ]);
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: false,
  });
  const before = sandbox.github.branchRequests.length;
  now = 10_000;
  expect(await launch().checkForUpdates()).toMatchObject({
    kind: "completed",
    checked: 2,
    available: 1,
    applied: 0,
  });
  expect(sandbox.github.branchRequests).toHaveLength(before);
});

it("makes progress when automatic downloads alone exceed a fresh window", async () => {
  await installChangedSkills(["alpha", "beta", "gamma"]);
  const { request } = sandbox.account;
  let now = 0;
  let remaining = 11;
  const branches: string[] = [];
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);
    if (!url.includes("/repos/")) return response;
    if (url.includes("/branches/")) branches.push(new URL(url).pathname);
    return withAllowance(response, --remaining, now / 1000 + 900, 11);
  };
  const launch = () => sandbox.launchEngine(undefined, () => now);
  const engine = launch();
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 3, total: 3, applied: 0, available: 3 },
  });
  now += 900_000;
  remaining = 11;
  const retry = launch();
  await expect(retry.checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(await retry.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 3, total: 3, applied: 2, available: 1 },
  });
  now += 900_000;
  remaining = 11;
  expect(await launch().checkForUpdates()).toMatchObject({
    kind: "completed",
    checked: 3,
    applied: 3,
    available: 0,
  });
  expect(branches).toEqual(
    ["alpha", "beta", "gamma", "alpha", "beta", "gamma"].map(
      (name) => "/repos/acme/" + name + "/branches/main"
    )
  );
});

it("finishes pending automatic updates without repeating an applied Skill or overwriting a Modified copy", async () => {
  await sandbox.enableTargets("cursor");
  await installChangedSkills(["alpha", "beta"], ["cursor"]);
  const { request } = sandbox.account;
  let now = 0;
  const branches: string[] = [];
  sandbox.account.request = async (url, init) => {
    if (url.includes("/branches/")) branches.push(new URL(url).pathname);
    if (!now && url.startsWith("https://raw.githubusercontent.com/acme/beta/"))
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "60" },
      });
    return request(url, init);
  };
  const launch = () => sandbox.launchEngine(undefined, () => now);
  const engine = launch();
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/i);
  const restarted = launch();
  expect(await restarted.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 2, total: 2, applied: 1, available: 1 },
  });
  await sandbox.seedTargetFolder("cursor", "beta", { local: "mine" });
  now = 60_000;
  branches.length = 0;
  expect(await restarted.checkForUpdates()).toMatchObject({
    kind: "completed",
    checked: 2,
    applied: 2,
    available: 0,
  });
  expect(branches).toEqual(["/repos/acme/beta/branches/main"]);
  expect(await restarted.listLibrarySkills()).toMatchObject([
    { name: "alpha", activeTargets: [{ copy: "synced" }] },
    { name: "beta", activeTargets: [{ copy: "modified" }] },
  ]);
});

it("checks 55 of 56 branches and retries only the last after restart and an independent scheduled failure", async () => {
  const seed = sandbox.launchEngine();
  const installs = [];
  for (let i = 0; i < 56; i++) {
    const name = "tool-" + String(i).padStart(2, "0");
    const repository = "acme/" + name;
    sandbox.github.publish(repository, { files: namedSkillFiles(name) });
    const { skills } = await seed.previewSource(repository);
    for (const { source } of skills) installs.push({ source, targetIds: [] });
  }
  await seed.installSkills(installs);
  let now = 0;
  let remaining = 60;
  const paths: string[] = [];
  let offline = false;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (offline) throw new Error("Offline");
    paths.push(new URL(url).pathname);
    return withAllowance(
      await request(url, init),
      --remaining,
      now / 1000 + 3600
    );
  };
  const launch = () => sandbox.launchEngine(undefined, () => now);
  await expect(launch().checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(paths).toHaveLength(55);
  const restarted = launch();
  expect(await restarted.getUpdateCheckState()).toMatchObject({
    retryAt: 3_600_000,
    interruption: { reason: "oversized", checked: 55, total: 56 },
  });
  now = 3_600_000;
  remaining = 60;
  expect(await restarted.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  expect(paths).toHaveLength(55);

  now = 86_400_000;
  offline = true;
  await expect(restarted.checkForUpdatesIfDue()).rejects.toThrow(
    /internet connection/
  );
  offline = false;
  now += 10_000;
  expect(await launch().checkForUpdatesIfDue()).toEqual({
    kind: "skipped",
  });
  const retry = launch();
  expect(await retry.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 55, total: 56, manual: true },
  });
  expect(await retry.checkForUpdates()).toMatchObject({
    kind: "completed",
    checked: 56,
  });
  expect(paths.slice(55)).toEqual(["/repos/acme/tool-55/branches/main"]);
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "cooldown",
    retryAt: now + 60_000,
  });
}, 30_000);
it("budgets an anonymous conditional request when the 304 omits allowance headers", async () => {
  const { request } = sandbox.account;
  let scanning = false;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);
    return scanning ? response : withAllowance(response, 7);
  };
  const engine = sandbox.launchEngine(undefined, () => 0);
  await installTwoBranches(sandbox, engine, "acme/tools");
  const before = sandbox.github.branchRequests.length;
  scanning = true;
  sandbox.github.publish("acme/tools", {
    files: {
      "gamma/SKILL.md": namedSkillFiles("gamma")["SKILL.md"],
      "gamma/guide": "new",
    },
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(
    sandbox.github.branchRequests.slice(before).map((r) => r.status)
  ).toEqual([304, 200]);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 2, total: 3 },
  });
});

it.each([undefined, "bad", "0"])(
  "stops at five with reset %s and permits a fresh observation after one minute",
  async (reset) => {
    for (const tool of ["alpha", "beta"])
      await sandbox.installSkill(`acme/${tool}`, namedSkillFiles(tool), []);
    let now = 0;
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      const response = await request(url, init);
      if (now) return withAllowance(response, 50);
      const headers = new Headers({ "X-RateLimit-Remaining": "5" });
      if (reset) headers.set("X-RateLimit-Reset", reset);
      return new Response(await response.arrayBuffer(), { headers });
    };
    const engine = sandbox.launchEngine(undefined, () => now);
    await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      reason: "reserve",
      retryAt: 60_000,
      interruption: { checked: 1, total: 2 },
    });
    now = 60_000;
    expect(await engine.checkForUpdates()).toMatchObject({
      kind: "completed",
      checked: 2,
    });
  }
);

it("budgets both branches of one repository and finishes shared work at the reserve after a 304", async () => {
  const { request } = sandbox.account;
  let now = 0;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);
    if (now === 0) return withAllowance(response, 6);
    return withAllowance(response, response.status === 304 ? 5 : 7, 4500);
  };
  const engine = sandbox.launchEngine(undefined, () => now);
  await installTwoBranches(sandbox, engine, "acme/tools");
  const before = sandbox.github.branchRequests.length;
  await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(sandbox.github.branchRequests).toHaveLength(before);
  now = 900_000;
  await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(sandbox.github.branchRequests.slice(before)).toMatchObject([
    { status: 304 },
  ]);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 2, total: 3 },
  });
});

it("uses the available batch when a full window cannot fit all branches", async () => {
  for (const tool of ["alpha", "beta", "gamma"])
    await sandbox.installSkill(`acme/${tool}`, namedSkillFiles(tool), []);
  const { request } = sandbox.account;
  let remaining = 7;
  let scanning = false;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);
    return withAllowance(response, scanning ? --remaining : remaining, 900, 7);
  };
  const engine = sandbox.launchEngine(undefined, () => 0);
  await engine.previewSource("acme/alpha");
  scanning = true;
  const before = sandbox.github.branchRequests.length;
  await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(
    sandbox.github.branchRequests.slice(before).map((r) => r.status)
  ).toEqual([304, 200]);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    reason: "reserve",
    interruption: { reason: "oversized", checked: 2, total: 3 },
  });
});

it.each(["bad", "0"])(
  "stops before an extra folder lookup, keeping the earlier valid deadline when reset is %s",
  async (reset) => {
    const paths = await publishChangedFolder(
      sandbox,
      "acme/tools",
      async (response, requestNumber) => {
        if (requestNumber === 1) return withAllowance(response, 6);
        return new Response(await response.arrayBuffer(), {
          headers: { "X-RateLimit-Remaining": "5", "X-RateLimit-Reset": reset },
        });
      }
    );
    const engine = sandbox.launchEngine(undefined, () => 0);
    await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
    expect(paths).toEqual([
      "/repos/acme/tools/branches/main",
      expect.stringContaining("/git/trees/"),
    ]);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      reason: "reserve",
      retryAt: 900_000,
      interruption: { checked: 0, total: 1 },
    });
    expect((await engine.listLibrarySkills())[0]?.update).toBeUndefined();
  }
);

it("retains results across a broken tree lookup and reconciles removals and replacements before retry", async () => {
  for (const name of ["alpha", "beta", "gamma", "gone", "last"]) {
    await sandbox.installSkill("acme/" + name, namedSkillFiles(name), []);
    sandbox.github.publish("acme/" + name, {
      files: { ...namedSkillFiles(name), guide: "changed" },
      private: name === "beta",
    });
  }
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (url.includes("/last/git/trees/")) throw new Error("Offline");
    return request(url, init);
  };
  const engine = sandbox.launchEngine(undefined, () => 0);
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 3, total: 5, available: 3, unavailable: 1 },
  });
  await engine.removeSkillFromLibrary("gone");
  await engine.removeSkillFromLibrary("gamma");
  sandbox.account.request = request;
  await sandbox.installSkill("other/gamma", namedSkillFiles("gamma"), []);
  const branches: string[] = [];
  sandbox.account.request = (url, init) => {
    if (url.includes("/branches/")) branches.push(new URL(url).pathname);
    return request(url, init);
  };
  const restarted = sandbox.launchEngine(undefined, () => 10_000);
  expect(await restarted.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 1, total: 4, available: 1, unavailable: 1 },
  });
  expect(await restarted.checkForUpdates()).toMatchObject({
    kind: "completed",
    checked: 3,
    available: 2,
    unavailable: 1,
    skills: expect.arrayContaining([
      expect.objectContaining({
        name: "beta",
        unavailableReason: expect.any(String),
      }),
    ]),
  });
  expect(branches).toEqual([
    "/repos/other/gamma/branches/main",
    "/repos/acme/last/branches/main",
  ]);
});

it("defers ten branches at 14 requests and starts at 15 on explicit retry", async () => {
  for (let i = 0; i < 10; i++)
    await sandbox.installSkill(
      `acme/tool-${i}`,
      namedSkillFiles(`tool-${i}`),
      []
    );
  let now = 0;
  let remaining = 14;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);
    return withAllowance(response, remaining, now === 0 ? 900 : 4500);
  };
  const launch = () => sandbox.launchEngine(undefined, () => now);
  const engine = launch();
  await engine.previewSource("acme/tool-0");
  const before = sandbox.github.branchRequests.length;
  await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(sandbox.github.branchRequests).toHaveLength(before);
  const restarted = launch();
  now = 899_999;
  expect(await restarted.getUpdateCheckState()).toMatchObject({
    kind: "waiting",
    reason: "reserve",
    anonymous: true,
    retryAt: 900_000,
    interruption: { reason: "reserve", checked: 0, total: 10, manual: true },
  });
  expect(await restarted.checkForUpdates()).toEqual({ kind: "skipped" });
  now++;
  remaining = 15;
  await restarted.previewSource("acme/tool-0");
  expect(await restarted.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
  expect(sandbox.github.branchRequests).toHaveLength(before + 1);
  expect(await restarted.checkForUpdates()).toMatchObject({
    kind: "completed",
    checked: 10,
  });
  expect(sandbox.github.branchRequests).toHaveLength(before + 11);
});
