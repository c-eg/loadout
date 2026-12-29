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

    if (reset) {
      return withAllowance(response, 4, reset);
    }

    return new Response(await response.arrayBuffer(), {
      headers: { "X-RateLimit-Remaining": "5" },
    });
  };

  function launch() {
    return sandbox.launchEngine(undefined, () => 0);
  }

  await expect(launch().checkForUpdates()).rejects.toThrow(/GitHub limits/);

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

it("retains the latest GitHub wait after a scheduled check and applying a known update", async () => {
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

  function launch() {
    return sandbox.launchEngine(undefined, () => 0);
  }

  expect(await launch().checkForUpdatesIfDue()).toMatchObject({ available: 1 });
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 120_000,
  });
  reset = 240;
  await launch().updateSkills([{ skillName: "alpha", commitSha }]);
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "github",
    retryAt: 240_000,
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
    if (!url.startsWith("https://raw.githubusercontent.com/")) {
      return withAllowance(await request(url, init), 0, 60);
    }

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

  function launch() {
    return sandbox.launchEngine(undefined, () => 0);
  }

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

  function launch() {
    return sandbox.launchEngine(undefined, () => 0);
  }

  const engine = launch();
  await expect(engine.previewSource("acme/alpha")).rejects.toThrow(
    /rate limit/
  );
  await removePath(cache);
  expect(await engine.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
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
  await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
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
    for (const tool of ["alpha", "beta"]) {
      await sandbox.installSkill(`acme/${tool}`, namedSkillFiles(tool), []);
    }

    let now = 0;
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      const response = await request(url, init);

      if (now) {
        return withAllowance(response, 50);
      }

      const headers = new Headers({ "X-RateLimit-Remaining": "5" });

      if (reset) {
        headers.set("X-RateLimit-Reset", reset);
      }

      return new Response(await response.arrayBuffer(), { headers });
    };
    const engine = sandbox.launchEngine(undefined, () => now);
    await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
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

    if (now === 0) {
      return withAllowance(response, 6);
    }

    return withAllowance(response, response.status === 304 ? 5 : 7, 4500);
  };
  const engine = sandbox.launchEngine(undefined, () => now);
  await installTwoBranches(sandbox, engine, "acme/tools");
  const before = sandbox.github.branchRequests.length;
  await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
  expect(sandbox.github.branchRequests).toHaveLength(before);
  now = 900_000;
  await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
  expect(sandbox.github.branchRequests.slice(before)).toMatchObject([
    { status: 304 },
  ]);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 2, total: 3 },
  });
});

it("uses the available batch when a full window cannot fit all branches", async () => {
  for (const tool of ["alpha", "beta", "gamma"]) {
    await sandbox.installSkill(`acme/${tool}`, namedSkillFiles(tool), []);
  }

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
  await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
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
        if (requestNumber === 1) {
          return withAllowance(response, 6);
        }

        return new Response(await response.arrayBuffer(), {
          headers: { "X-RateLimit-Remaining": "5", "X-RateLimit-Reset": reset },
        });
      }
    );
    const engine = sandbox.launchEngine(undefined, () => 0);
    await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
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
    if (url.includes("/last/git/trees/")) {
      throw new Error("Offline");
    }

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
    if (url.includes("/branches/")) {
      branches.push(new URL(url).pathname);
    }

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
  for (let i = 0; i < 10; i++) {
    await sandbox.installSkill(
      `acme/tool-${i}`,
      namedSkillFiles(`tool-${i}`),
      []
    );
  }

  let now = 0;
  let remaining = 14;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);

    return withAllowance(response, remaining, now === 0 ? 900 : 4500);
  };

  function launch() {
    return sandbox.launchEngine(undefined, () => now);
  }

  const engine = launch();
  await engine.previewSource("acme/tool-0");
  const before = sandbox.github.branchRequests.length;
  await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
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
  expect(await restarted.checkForUpdates()).toMatchObject({
    kind: "skipped",
    reason: "waiting",
  });
  now++;
  remaining = 15;
  await restarted.previewSource("acme/tool-0");
  expect(await restarted.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
  expect(sandbox.github.branchRequests).toHaveLength(before + 1);
  expect(await restarted.checkForUpdates()).toMatchObject({
    kind: "completed",
    checked: 10,
  });
  expect(sandbox.github.branchRequests).toHaveLength(before + 11);
});
