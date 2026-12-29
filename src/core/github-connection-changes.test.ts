import { afterEach, describe, expect, it, vi } from "vitest";
import { connectSteps } from "./testing/connect-github";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { gate } from "./testing/gate";
import { namedSkillFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const { connect, publishPrivate, afterEachBranch, watchAnonymousRequests } =
  connectSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

async function installThree() {
  const names = ["alpha", "beta", "gamma"];

  for (const name of names) {
    publishPrivate(`acme/${name}`, namedSkillFiles(name));
  }

  const engine = await connect();

  for (const name of names) {
    const { source } = await previewOnlySkill(engine, `acme/${name}`);
    await engine.installSkills([{ source, targetIds: [] }]);
  }
}

describe("work that is under way when the connection changes", () => {
  it("never carries on without the account it started with", async () => {
    await installThree();
    afterEachBranch(() => engine.disconnectGitHub());
    const anonymous = watchAnonymousRequests();
    const engine = sandbox.launchEngine();
    await expect(engine.checkForUpdates()).rejects.toThrow(
      /connection changed/
    );
    expect(await engine.getUpdateCheckState()).toMatchObject({
      interruption: { reason: "failed", checked: 1, unavailable: 0 },
    });
    await engine.connectGitHub();
    await expect(engine.previewSource("acme/alpha")).rejects.toThrow(
      /connection changed/
    );
    expect(anonymous).toEqual([]);
  });

  it.each(["connectGitHub", "retryGitHub"] as const)(
    "sends GitHub nothing once the user disconnects during %s",
    async (change) => {
      if (change === "retryGitHub") {
        await connect();
      }

      const { cli } = sandbox.account;
      const { readToken } = cli;
      const asked = gate();
      const held = gate();
      cli.readToken = async (login) => {
        asked.release();
        await held.waiting;

        return readToken(login);
      };
      const before = cli.calls.length;
      const requests = vi.spyOn(sandbox.account, "request");
      const engine = sandbox.launchEngine();
      const changing = engine[change]();
      await asked.waiting;
      await engine.disconnectGitHub();
      held.release();
      expect(await changing).toEqual({ kind: "disconnected" });
      expect(requests).not.toHaveBeenCalled();
      expect(cli.calls).toHaveLength(before + 1);
    }
  );

  it("finishes an install that only waits for files it has already asked for", async () => {
    publishPrivate("acme/alpha", namedSkillFiles("alpha"));
    const { request } = sandbox.account;
    const asked = gate();
    const held = gate();
    let installing = false;
    sandbox.account.request = async (url, init) => {
      if (installing && url.includes("/git/blobs/")) {
        asked.release();
        await held.waiting;
      }

      return request(url, init);
    };
    const engine = await connect();
    const { source } = await previewOnlySkill(engine, "acme/alpha");
    installing = true;
    const install = engine.installSkills([{ source, targetIds: [] }]);
    await asked.waiting;
    await engine.disconnectGitHub();
    held.release();
    expect(await install).toMatchObject([{ name: "alpha" }]);
  });

  it("finishes anonymously if the user connects meanwhile, and looks again as the account", async () => {
    await installThree();
    await sandbox.launchEngine().disconnectGitHub();
    sandbox.github.publish("acme/alpha", { files: namedSkillFiles("alpha") });
    let gone = true;
    afterEachBranch(() => engine.connectGitHub());
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (gone && url.includes("/gamma/")) {
        throw new Error("Offline");
      }

      return request(url, init);
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    await expect(engine.checkForUpdates()).rejects.toThrow(/internet/);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      interruption: { checked: 1, unavailable: 1 },
    });
    gone = false;
    vi.setSystemTime(Date.now() + 10_000);
    expect(await engine.checkForUpdates()).toMatchObject({
      checked: 3,
      unavailable: 0,
    });
  });
});
