import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCoreEngine } from "./core-engine";
import { configureGitHub } from "./sources/github-source-adapter";
import { connectSteps } from "./testing/connect-github";
import { useCoreSandbox } from "./testing/core-sandbox";
import { filesIn } from "./testing/folder-files";
import { gate } from "./testing/gate";
import { pdfToolsFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const { installPdfTools, connect, publishPrivate } = connectSteps(sandbox);
const connected = { kind: "connected", login: "octocat" };
const disconnected = { kind: "disconnected" };

function savedConnection() {
  return join(sandbox.dataDir, "github-connection.json");
}

async function savedFiles() {
  return JSON.stringify(await filesIn(sandbox.dataDir));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("without a GitHub CLI connection", () => {
  it("finds, installs and checks public Skills without ever asking GitHub CLI", async () => {
    sandbox.github.publish("acme/public", { files: pdfToolsFiles });
    const request = vi.spyOn(sandbox.account, "request");
    const engine = sandbox.launchEngine();
    expect(await engine.getGitHubStatus()).toEqual(disconnected);
    expect(await installPdfTools(engine, "acme/public")).toEqual(pdfToolsFiles);
    expect(await engine.checkForUpdates()).toMatchObject({ checked: 1 });
    expect(await engine.retryGitHub()).toEqual(disconnected);
    expect(sandbox.account.cli.calls).toEqual([]);
    expect(request).toHaveBeenCalled();

    for (const [, init] of request.mock.calls) {
      expect(new Headers(init.headers).has("authorization")).toBe(false);
    }
  });

  it.each([
    ["GitHub CLI is missing", { kind: "missing" }],
    ["it is too old", { kind: "outdated", version: "2.39.2" }],
    ["nobody is signed in", { kind: "signed-out" }],
  ] as const)(
    "says what to set up when %s, then connects",
    async (_, setup) => {
      const { cli } = sandbox.account;
      cli.problem = setup;
      const engine = sandbox.launchEngine();
      expect(await engine.connectGitHub()).toEqual(setup);
      expect(await engine.getGitHubStatus()).toEqual(disconnected);
      cli.problem = undefined;
      expect(await engine.connectGitHub()).toEqual(connected);
    }
  );

  it("asks for a new sign-in if GitHub no longer accepts the one in GitHub CLI", async () => {
    sandbox.github.rejectToken("gho_fixture");
    const engine = sandbox.launchEngine();
    expect(await engine.connectGitHub()).toEqual({ kind: "signed-out" });
    expect(await engine.getGitHubStatus()).toEqual(disconnected);
  });

  it.each([
    ["GitHub CLI fails", /GitHub CLI couldn't/],
    ["GitHub can't be reached", /internet connection/],
    ["GitHub names no account", /couldn't confirm/],
  ])("stays disconnected and can try again when %s", async (what, reason) => {
    const { cli, request } = sandbox.account;

    if (what === "GitHub CLI fails") {
      cli.problem = { kind: "failed" };
    }

    sandbox.account.request = async (url, init) => {
      if (!url.endsWith("/user")) {
        return request(url, init);
      }

      if (what === "GitHub can't be reached") {
        throw new Error("gho_fixture");
      }

      return Response.json({ login: "--not a login" });
    };
    const engine = sandbox.launchEngine();
    await expect(engine.connectGitHub()).rejects.toThrow(reason);
    await expect(engine.connectGitHub()).rejects.not.toThrow(/gho_/);
    expect(await sandbox.launchEngine().getGitHubStatus()).toEqual(
      disconnected
    );
  });
});

describe("connecting to GitHub CLI", () => {
  it("reads private repositories as the active account, and stays connected after a restart", async () => {
    publishPrivate();
    const { cli } = sandbox.account;
    const engine = sandbox.launchEngine();
    expect(await engine.connectGitHub()).toEqual(connected);
    expect(await installPdfTools(engine, "acme/private")).toEqual(
      pdfToolsFiles
    );
    // By name too, because that is how Loadout asks from now on.
    expect(cli.calls).toEqual([undefined, "octocat"]);

    // Another account in the terminal doesn't change which one Loadout uses.
    cli.tokens.set("work", "gho_work");
    cli.active = "work";
    const restarted = sandbox.launchEngine();
    expect(await restarted.getGitHubStatus()).toEqual(connected);
    expect(cli.calls).toHaveLength(2);
    expect(await restarted.checkForUpdates()).toMatchObject({ checked: 1 });
    expect(cli.calls).toEqual([undefined, "octocat", "octocat"]);
  });

  it("saves only the name of the account", async () => {
    publishPrivate();
    const engine = await connect();
    await installPdfTools(engine, "acme/private");
    await engine.checkForUpdates();
    expect(JSON.parse(await readFile(savedConnection(), "utf8"))).toEqual({
      login: "octocat",
    });
    expect(await savedFiles()).not.toContain("gho_");
  });

  it.each(["ghp_classic", "github_pat_fine_grained", "ghu_app"])(
    "accepts the %s kind of token",
    async (token) => {
      publishPrivate();
      sandbox.account.cli.tokens.set("octocat", token);
      sandbox.github.acceptToken(token, "octocat");
      const engine = await connect();
      expect(await engine.previewSource("acme/private")).toMatchObject({
        repository: "acme/private",
      });
    }
  );

  it("returns to anonymous access on Disconnect, keeping Skills and GitHub CLI as they are", async () => {
    publishPrivate();
    sandbox.github.publish("acme/public", { files: pdfToolsFiles });
    const engine = await connect();
    const installed = await installPdfTools(engine, "acme/private");
    const { calls, tokens } = sandbox.account.cli;
    const before = calls.length;
    expect(await engine.disconnectGitHub()).toEqual(disconnected);
    await expect(engine.previewSource("acme/private")).rejects.toThrow(
      /no public/
    );
    expect(await engine.previewSource("acme/public")).toMatchObject({
      repository: "acme/public",
    });
    expect(calls).toHaveLength(before);
    expect(tokens.get("octocat")).toBe("gho_fixture");
    expect(await savedFiles()).not.toContain("octocat");
    expect(await sandbox.launchEngine().getGitHubStatus()).toEqual(
      disconnected
    );
    expect(await filesIn(join(sandbox.dataDir, "library/pdf-tools"))).toEqual(
      installed
    );
  });

  it("connects to another account after disconnecting", async () => {
    const { cli } = sandbox.account;
    const engine = await connect();
    await engine.disconnectGitHub();
    cli.tokens.set("work", "gho_work");
    sandbox.github.acceptToken("gho_work", "work");
    cli.active = "work";
    const work = { kind: "connected", login: "work" };
    expect(await engine.connectGitHub()).toEqual(work);
    // Connecting again changes nothing until the user disconnects.
    cli.active = "octocat";
    expect(await engine.connectGitHub()).toEqual(work);
  });

  it("needs a new sign-in if GitHub CLI has the account under an older name", async () => {
    sandbox.github.acceptToken("gho_fixture", "octodog");
    const engine = sandbox.launchEngine();
    await expect(engine.connectGitHub()).rejects.toThrow(
      /doesn't know .*@octodog.*gh auth login/
    );
    expect(await engine.getGitHubStatus()).toEqual(disconnected);
  });

  it("stays disconnected if the user disconnects before it is done", async () => {
    const { request } = sandbox.account;
    const asked = gate();
    const held = gate();
    sandbox.account.request = async (url, init) => {
      asked.release();
      await held.waiting;

      return request(url, init);
    };
    const engine = sandbox.launchEngine();
    const connecting = engine.connectGitHub();
    await asked.waiting;
    await engine.disconnectGitHub();
    held.release();
    expect(await connecting).toEqual(disconnected);
    expect(await sandbox.launchEngine().getGitHubStatus()).toEqual(
      disconnected
    );
  });
});

describe("the saved connection", () => {
  it.each(["{", "null", '{"login":7}', '{"login":"--hostname evil"}'])(
    "doesn't count %s as the user's consent",
    async (saved) => {
      sandbox.github.publish("acme/public", { files: pdfToolsFiles });
      await mkdir(sandbox.dataDir, { recursive: true });
      await writeFile(savedConnection(), saved);
      const engine = sandbox.launchEngine();
      expect(await engine.getGitHubStatus()).toEqual(disconnected);
      await engine.previewSource("acme/public");
      expect(sandbox.account.cli.calls).toEqual([]);
    }
  );

  it("doesn't fall back to anonymous access if it can't be read", async () => {
    await mkdir(savedConnection(), { recursive: true });
    const request = vi.spyOn(sandbox.account, "request");
    const engine = sandbox.launchEngine();
    await expect(engine.previewSource("acme/public")).rejects.toThrow(
      "couldn't read your GitHub CLI connection"
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("isn't made if it can't be saved", async () => {
    const engine = sandbox.launchEngine();
    expect(await engine.getGitHubStatus()).toEqual(disconnected);
    await mkdir(savedConnection(), { recursive: true });
    await expect(engine.connectGitHub()).rejects.toThrow(
      "couldn't save your GitHub CLI connection"
    );
    expect(await engine.getGitHubStatus()).toEqual(disconnected);
  });
});

it.each(["apiBaseUrl", "rawBaseUrl"] as const)(
  "never uses a saved connection while %s points somewhere else",
  async (endpoint) => {
    sandbox.github.publish("acme/public", { files: pdfToolsFiles });
    await connect();
    const { cli } = sandbox.account;
    const before = cli.calls.length;
    const { request } = sandbox.account;
    const sent = vi.fn<typeof request>((url, init) =>
      url.startsWith("https://") ? request(url, init) : fetch(url, init)
    );
    const engine = createCoreEngine({
      dataDir: sandbox.dataDir,
      host: sandbox.localHost(),
      openGitHub: configureGitHub({
        [endpoint]: sandbox.github[endpoint],
        cli,
        request: sent,
      }),
      fileManager: { async openFolder() {} },
      async openExternal() {},
    });
    expect(await engine.getGitHubStatus()).toEqual({ kind: "unavailable" });
    expect(await engine.connectGitHub()).toEqual({ kind: "unavailable" });
    await engine.previewSource("acme/public");
    await expect(engine.previewSource("acme/missing")).rejects.toMatchObject({
      canConnect: false,
    });
    expect(cli.calls).toHaveLength(before);

    for (const [, init] of sent.mock.calls) {
      expect(new Headers(init.headers).has("authorization")).toBe(false);
    }
  }
);
