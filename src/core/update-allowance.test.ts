import { expect, it } from "vitest";
import {
  installTwoBranches,
  publishChangedFolder,
  useCoreSandbox,
} from "./testing/core-sandbox";
import { withAllowance } from "./testing/fake-github-account";
import { namedSkillFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

it("replaces the provisional wait with the reset learned while adding a Skill", async () => {
  const repository = "acme/tools";
  await sandbox.installSkill(repository, namedSkillFiles("alpha"), []);
  sandbox.github.publish(repository, {
    files: { ...namedSkillFiles("alpha"), guide: "new" },
  });
  let adding = false;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);
    if (adding) return withAllowance(response, 4);
    return new Response(await response.arrayBuffer(), {
      headers: { "X-RateLimit-Remaining": "5" },
    });
  };
  const launch = () => sandbox.launchEngine(undefined, () => 0);
  const engine = launch();
  await expect(engine.checkForUpdates()).rejects.toThrow(/reserve/i);
  expect(await engine.getUpdateCheckState()).toMatchObject({ retryAt: 60_000 });
  adding = true;
  await engine.previewSource(repository);
  expect(await launch().getUpdateCheckState()).toMatchObject({
    reason: "reserve",
    retryAt: 900_000,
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
