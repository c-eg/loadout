import { expect, it } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";
import { withAllowance } from "./testing/fake-github-account";
import { namedSkillFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();

async function installChangedSkills(
  names: string[],
  targets: Array<"cursor"> = []
) {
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
      if (url.includes("raw.githubusercontent.com")) {
        throw new Error("Offline");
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
  for (const name of ["alpha", "beta"]) {
    await sandbox.installSkill("acme/" + name, namedSkillFiles(name), []);
  }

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
    if (offline && url.includes("raw.githubusercontent.com")) {
      throw new Error("Offline");
    }

    return request(url, init);
  };

  function launch() {
    return sandbox.launchEngine(undefined, () => now);
  }

  const engine = launch();
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/internet connection/);
  offline = false;
  const update = (await engine.listLibrarySkills())[0]?.update;

  if (update?.kind !== "available") {
    throw new Error("Expected an update for alpha");
  }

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

    if (!url.includes("/repos/")) {
      return response;
    }

    if (url.includes("/branches/")) {
      branches.push(new URL(url).pathname);
    }

    return withAllowance(response, --remaining, now / 1000 + 900, 11);
  };

  function launch() {
    return sandbox.launchEngine(undefined, () => now);
  }

  const engine = launch();
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await expect(engine.checkForUpdates()).rejects.toThrow(/GitHub limits/);
  expect(await engine.getUpdateCheckState()).toMatchObject({
    interruption: { checked: 3, total: 3, applied: 0, available: 3 },
  });
  now += 900_000;
  remaining = 11;
  const retry = launch();
  await expect(retry.checkForUpdates()).rejects.toThrow(/GitHub limits/);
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
    if (url.includes("/branches/")) {
      branches.push(new URL(url).pathname);
    }

    if (
      !now &&
      url.startsWith("https://raw.githubusercontent.com/acme/beta/")
    ) {
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "60" },
      });
    }

    return request(url, init);
  };

  function launch() {
    return sandbox.launchEngine(undefined, () => now);
  }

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

    for (const { source } of skills) {
      installs.push({ source, targetIds: [] });
    }
  }

  await seed.installSkills(installs);
  let now = 0;
  let remaining = 60;
  const paths: string[] = [];
  let offline = false;
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (offline) {
      throw new Error("Offline");
    }

    paths.push(new URL(url).pathname);

    return withAllowance(
      await request(url, init),
      --remaining,
      now / 1000 + 3600
    );
  };

  function launch() {
    return sandbox.launchEngine(undefined, () => now);
  }

  await expect(launch().checkForUpdates()).rejects.toThrow(/GitHub limits/);
  expect(paths).toHaveLength(55);
  const restarted = launch();
  expect(await restarted.getUpdateCheckState()).toMatchObject({
    retryAt: 3_600_000,
    interruption: { reason: "oversized", checked: 55, total: 56 },
  });
  now = 3_600_000;
  remaining = 60;
  expect(await restarted.checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
  });
  expect(paths).toHaveLength(55);

  now = 86_400_000;
  offline = true;
  await expect(restarted.checkForUpdatesIfDue()).rejects.toThrow(
    /internet connection/
  );
  offline = false;
  now += 10_000;
  expect(await launch().checkForUpdatesIfDue()).toMatchObject({
    kind: "skipped",
    reason: "not-due",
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
