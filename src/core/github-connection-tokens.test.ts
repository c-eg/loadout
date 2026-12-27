import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CoreEngine, GitHubStatus } from "./api";
import type { GitHubCliAnswer } from "./sources/github-cli";
import { connectSteps } from "./testing/connect-github";
import { useCoreSandbox } from "./testing/core-sandbox";
import { gate } from "./testing/gate";
import { pdfToolsFiles, slidesFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const { installPdfTools, connect } = connectSteps(sandbox);
const connected = { kind: "connected", login: "octocat" };

function publishPrivate(repository = "acme/private") {
  sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
}

// What GitHub CLI does with a token that expires.
function rotateToken(token = "gho_rotated") {
  sandbox.github.rejectToken(sandbox.account.cli.tokens.get("octocat")!);
  sandbox.github.acceptToken(token, "octocat");
  sandbox.account.cli.tokens.set("octocat", token);
}

function watchAnonymousRequests() {
  const { request } = sandbox.account;
  const anonymous: string[] = [];
  sandbox.account.request = (url, init) => {
    if (!new Headers(init.headers).has("authorization")) anonymous.push(url);
    return request(url, init);
  };
  return anonymous;
}

function expectAttention(status: GitHubStatus, message: RegExp) {
  expect(status).toEqual({
    kind: "needs-attention",
    login: "octocat",
    message: expect.stringMatching(message),
  });
}

async function expectBroken(engine: CoreEngine, message: RegExp) {
  sandbox.github.publish("acme/public", { files: pdfToolsFiles });
  await expect(engine.previewSource("acme/public")).rejects.toThrow(message);
  await expect(engine.previewSource("acme/public")).rejects.toThrow(/Settings/);
  expectAttention(await engine.getGitHubStatus(), message);
}

describe("a token that GitHub CLI replaces", () => {
  it("is read again once when GitHub refuses the old one", async () => {
    publishPrivate();
    const engine = await connect();
    rotateToken();
    expect(await installPdfTools(engine, "acme/private")).toEqual(
      pdfToolsFiles
    );
    expect(sandbox.account.cli.calls).toEqual([undefined, "octocat"]);
    expect(await engine.getGitHubStatus()).toEqual(connected);
  });

  it("is only read once for requests that need it together", async () => {
    publishPrivate();
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    await connect();
    const { cli } = sandbox.account;
    const { readToken } = cli;
    let running = 0;
    cli.readToken = async (login) => {
      running++;
      expect(running).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running--;
      return readToken(login);
    };
    const engine = sandbox.launchEngine();
    const previewBoth = () =>
      Promise.all([
        engine.previewSource("acme/private"),
        engine.previewSource("acme/slides"),
      ]);
    await previewBoth();
    expect(cli.calls).toEqual([undefined, "octocat"]);
    rotateToken();
    await previewBoth();
    expect(cli.calls).toEqual([undefined, "octocat", "octocat"]);
  });

  it("keeps what Loadout knows about a branch", async () => {
    sandbox.github.publish("acme/tools", { files: pdfToolsFiles });
    const engine = await connect();
    await engine.previewSource("acme/tools");
    rotateToken();
    await engine.previewSource("acme/tools");
    expect(sandbox.github.branchRequests.at(-1)?.status).toBe(304);
    // Another connection could see something else, even for the same account.
    await engine.disconnectGitHub();
    await engine.connectGitHub();
    await engine.previewSource("acme/tools");
    expect(sandbox.github.branchRequests.at(-1)?.status).toBe(200);
  });

  it("never replaces one from an earlier connection", async () => {
    const { request, cli } = sandbox.account;
    const started = gate();
    const pending = gate();
    sandbox.account.request = async (url, init) => {
      if (!url.includes("/repos/")) return request(url, init);
      started.release();
      await pending.waiting;
      return new Response(null, { status: 401 });
    };
    const engine = await connect();
    const preview = engine.previewSource("acme/private");
    await started.waiting;
    await engine.disconnectGitHub();
    await engine.connectGitHub();
    pending.release();
    await expect(preview).rejects.toThrow(/connection changed/);
    expect(cli.calls).toEqual([undefined, undefined]);
    expect(await engine.getGitHubStatus()).toEqual(connected);
  });

  it("isn't used once the user disconnects while GitHub CLI looks for it", async () => {
    await connect();
    const { cli } = sandbox.account;
    const { readToken } = cli;
    const started = gate();
    const pending = gate();
    cli.readToken = async (login) => {
      started.release();
      await pending.waiting;
      return readToken(login);
    };
    const requests = vi.spyOn(sandbox.account, "request");
    const engine = sandbox.launchEngine();
    const preview = engine.previewSource("acme/private");
    await started.waiting;
    expect(await engine.disconnectGitHub()).toEqual({ kind: "disconnected" });
    pending.release();
    await expect(preview).rejects.toThrow(/connection changed/);
    expect(requests).not.toHaveBeenCalled();
  });
});

describe("a connection that stops working", () => {
  const problems: [string, GitHubCliAnswer, RegExp][] = [
    ["GitHub CLI is gone", { kind: "missing" }, /can't find GitHub CLI/],
    [
      "GitHub CLI is too old",
      { kind: "outdated", version: "2.39.2" },
      /2\.39\.2.*2\.40/,
    ],
    [
      "the account signed out",
      { kind: "account-missing" },
      /@octocat.*gh auth login/,
    ],
    ["GitHub CLI fails", { kind: "failed" }, /couldn't get a token/],
  ];

  it.each(problems)(
    "says so and never turns anonymous when %s, until Retry finds it fixed",
    async (_, problem, message) => {
      await connect();
      const { cli } = sandbox.account;
      cli.problem = problem;
      const anonymous = watchAnonymousRequests();
      const engine = sandbox.launchEngine();
      await expectBroken(engine, message);
      expect(anonymous).toEqual([]);
      expectAttention(await engine.retryGitHub(), message);
      // It is still the user's choice after a restart.
      expect(await sandbox.launchEngine().getGitHubStatus()).toEqual(connected);
      cli.problem = undefined;
      expect(await engine.retryGitHub()).toEqual(connected);
      expect(cli.calls.at(-1)).toBe("octocat");
      expect(await engine.previewSource("acme/public")).toMatchObject({
        repository: "acme/public",
      });
    }
  );

  it("needs attention when GitHub refuses a fresh token too", async () => {
    const anonymous = watchAnonymousRequests();
    const engine = await connect();
    const refused = /no longer accepts/;
    sandbox.github.rejectToken("gho_fixture");
    await expectBroken(engine, refused);
    expect(anonymous).toEqual([]);
    expectAttention(await engine.retryGitHub(), refused);
    rotateToken();
    expect(await engine.retryGitHub()).toEqual(connected);
  });

  it("says so even if its request allowance can't be saved", async () => {
    await mkdir(join(sandbox.dataDir, "github-allowance.json"), {
      recursive: true,
    });
    const engine = await connect();
    sandbox.github.rejectToken("gho_fixture");
    await expect(engine.previewSource("acme/tools")).rejects.toThrow(
      /no longer accepts/
    );
  });

  it("is why a check stopped partway, even after a restart", async () => {
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      const response = await request(url, init);
      if (url.includes("/branches/")) sandbox.github.rejectToken("gho_fixture");
      return response;
    };
    const engine = await connect();
    await expect(engine.checkForUpdates()).rejects.toThrow(/no longer accepts/);
    const stopped = { interruption: { reason: "connection", checked: 1 } };
    expect(await engine.getUpdateCheckState()).toMatchObject(stopped);
    const restarted = sandbox.launchEngine();
    expect(await restarted.getUpdateCheckState()).toMatchObject(stopped);
  });

  it("works again by itself once GitHub CLI does", async () => {
    publishPrivate();
    await connect();
    const { cli } = sandbox.account;
    cli.problem = { kind: "failed" };
    const engine = sandbox.launchEngine();
    await expect(engine.previewSource("acme/private")).rejects.toThrow(
      /couldn't get a token/
    );
    cli.problem = undefined;
    await engine.previewSource("acme/private");
    expect(await engine.getGitHubStatus()).toEqual(connected);
  });

  it("doesn't confirm an account that GitHub has renamed", async () => {
    const engine = await connect();
    sandbox.github.acceptToken("gho_fixture", "octodog");
    expect(await engine.retryGitHub()).toMatchObject({
      kind: "needs-attention",
      message: expect.stringMatching(/@octocat is now @octodog/),
    });
  });

  it("explains a Retry that can't reach GitHub", async () => {
    const engine = await connect();
    sandbox.account.request = async () => {
      throw new Error("Offline");
    };
    const offline = sandbox.launchEngine();
    expectAttention(await offline.retryGitHub(), /couldn't be reached/);
    expect(await engine.getGitHubStatus()).toEqual(connected);
  });

  it("returns to anonymous access on Disconnect", async () => {
    sandbox.github.publish("acme/public", { files: pdfToolsFiles });
    await connect();
    sandbox.account.cli.problem = { kind: "missing" };
    const engine = sandbox.launchEngine();
    await expect(engine.previewSource("acme/public")).rejects.toThrow(
      /can't find GitHub CLI/
    );
    await engine.disconnectGitHub();
    expect(await engine.previewSource("acme/public")).toMatchObject({
      repository: "acme/public",
    });
  });
});
