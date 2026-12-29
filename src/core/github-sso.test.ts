import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubSsoError } from "./api";
import { connectSteps } from "./testing/connect-github";
import { previewOnlySkill, useCoreSandbox } from "./testing/core-sandbox";
import { withAllowance } from "./testing/fake-github-account";
import { filesIn } from "./testing/folder-files";
import { revisedPdfToolsFiles, slidesFiles } from "./testing/skill-fixtures";

const sandbox = useCoreSandbox();
const { connect, publishPrivate } = connectSteps(sandbox);

const ssoUrl = "https://github.com/orgs/acme/sso?authorization_request=AZSCK";
const required = `required; url=${ssoUrl}`;
const reason =
  "acme uses SAML single sign-on. Authorize GitHub CLI for it on GitHub, then try again.";

async function installBoth() {
  publishPrivate("acme/tools");
  publishPrivate("studio/slides", slidesFiles);
  const engine = await connect();

  for (const repository of ["acme/tools", "studio/slides"]) {
    const { source } = await previewOnlySkill(engine, repository);
    await engine.installSkills([{ source, targetIds: [] }]);
  }

  return engine;
}

async function updateOf(
  engine: Awaited<ReturnType<typeof connect>>,
  name: string
) {
  const skills = await engine.listLibrarySkills();

  return skills.find((skill) => skill.name === name)?.update;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("an organization that requires SAML single sign-on", () => {
  it("says who has to authorize what, and where, when finding Skills", async () => {
    publishPrivate("acme/tools");
    sandbox.github.requireSso("acme", required);
    const engine = await connect();
    const problem = await engine.previewSource("acme/tools").catch(String);
    expect(problem).toContain(reason);
    await expect(engine.previewSource("acme/tools")).rejects.toMatchObject({
      constructor: GitHubSsoError,
      url: ssoUrl,
    });
    // GitHub answers this about a tag too, before Loadout can explain it.
    await expect(
      engine.previewSource("https://github.com/acme/tools/releases/tag/v1")
    ).rejects.toMatchObject({ url: ssoUrl });
    expect(await engine.getGitHubStatus()).toMatchObject({ kind: "connected" });

    sandbox.github.authorizeSso("acme");
    expect(await engine.previewSource("acme/tools")).toMatchObject({
      repository: "acme/tools",
    });
  });

  it.each([
    "required",
    "required; url=http://github.com/orgs/acme/sso",
    "required; url=https://github.com.example.org/orgs/acme/sso",
    "required; url=https://github.com@example.org/orgs/acme/sso",
    "required; url=https://cli.github.com/sso",
    "required; url=https://github.com:8443/orgs/acme/sso",
    "required; url=javascript:alert(1)",
    "required; url=",
  ])("offers no link for %s", async (header) => {
    publishPrivate("acme/tools");
    sandbox.github.requireSso("acme", header);
    const engine = await connect();
    await expect(engine.previewSource("acme/tools")).rejects.toMatchObject({
      message: reason,
      url: undefined,
    });
  });

  it("isn't mistaken for a rate limit, or a Skill that can't be used", async () => {
    publishPrivate("acme/tools");
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (url.includes("/git/blobs/")) {
        sandbox.github.requireSso("acme", required);
      }

      const response = await request(url, init);

      return response.status === 403 ? withAllowance(response, 0) : response;
    };
    const engine = await connect();
    await expect(engine.previewSource("acme/tools")).rejects.toMatchObject({
      message: reason,
      url: ssoUrl,
    });
  });

  it("shows that the account works again", async () => {
    publishPrivate("acme/tools");
    await connect();
    const { cli } = sandbox.account;
    cli.problem = { kind: "missing" };
    const engine = sandbox.launchEngine();
    await expect(engine.previewSource("acme/tools")).rejects.toThrow(
      /can't find GitHub CLI/
    );
    cli.problem = undefined;
    sandbox.github.requireSso("acme", required);
    await expect(engine.previewSource("acme/tools")).rejects.toThrow(reason);
    expect(await engine.getGitHubStatus()).toMatchObject({ kind: "connected" });
  });

  it("stops an install with the same explanation", async () => {
    publishPrivate("acme/tools");
    const engine = await connect();
    const { source } = await previewOnlySkill(engine, "acme/tools");
    sandbox.github.requireSso("acme", required);
    await expect(
      engine.installSkills([{ source, targetIds: [] }])
    ).rejects.toMatchObject({ message: reason, url: ssoUrl });
    expect(await engine.listLibrarySkills()).toEqual([]);
  });
});

describe("a Skill Update Check that single sign-on gets in the way of", () => {
  it("checks everything else, and never saves the link", async () => {
    const engine = await installBoth();
    sandbox.github.requireSso("acme", required);
    expect(await engine.checkForUpdates()).toMatchObject({
      checked: 1,
      unavailable: 1,
    });
    expect(await updateOf(engine, "pdf-tools")).toEqual({
      kind: "unavailable",
      reason,
      ssoUrl,
    });
    expect(JSON.stringify(await filesIn(sandbox.dataDir))).not.toContain(
      "authorization_request"
    );
    // The link stops working after an hour, but the reason doesn't.
    expect(await updateOf(sandbox.launchEngine(), "pdf-tools")).toEqual({
      kind: "unavailable",
      reason,
    });
  });

  it("looks again once the user retries an interrupted check", async () => {
    await installBoth();
    sandbox.github.requireSso("acme", required);
    const { request } = sandbox.account;
    let offline = true;
    sandbox.account.request = async (url, init) => {
      if (offline && url.includes("/slides/branches/")) {
        throw new Error("Offline");
      }

      return request(url, init);
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    await expect(engine.checkForUpdates()).rejects.toThrow(/internet/);
    expect(await engine.getUpdateCheckState()).toMatchObject({
      interruption: { unavailable: 1 },
    });
    offline = false;
    sandbox.github.authorizeSso("acme");
    vi.setSystemTime(Date.now() + 10_000);
    expect(await engine.checkForUpdates()).toMatchObject({
      checked: 2,
      unavailable: 0,
    });
  });

  it("says so in place of an update it can't download", async () => {
    const engine = await installBoth();
    const { commitSha } = publishPrivate("acme/tools", revisedPdfToolsFiles);
    await engine.checkForUpdates();
    sandbox.github.requireSso("acme", required);
    await expect(
      engine.updateSkills([{ skillName: "pdf-tools", commitSha }])
    ).rejects.toThrow(reason);
    expect(await updateOf(engine, "pdf-tools")).toMatchObject({
      kind: "unavailable",
      ssoUrl,
    });
  });
});
