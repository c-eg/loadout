import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { checkbox, repositoryField } from "../testing/add-skills";
import {
  expectToast,
  findAddButton,
  findSkillRow,
  findSkills,
  openSkill,
  openTool,
  showUpdates,
  tab,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const setUp = { name: "Set up in Settings" };

beforeEach(async () => {
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  sandbox.github.publish("acme/private", {
    private: true,
    files: pdfToolsFiles,
  });
});

async function openConnected() {
  const engine = sandbox.launchEngine();
  await engine.connectGitHub();
  renderLoadout(engine);

  return { engine, user: userEvent.setup() };
}

describe("a repository Loadout can't see", () => {
  it("leads to Settings, and is found by the time the user is back", async () => {
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkills(user, "acme/private");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout can’t see acme/private. If it’s private, connect GitHub CLI. If not, check the spelling."
    );
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", setUp)).toHaveFocus();
    await user.keyboard("{Enter}");
    const heading = screen.getByRole("heading", { name: "GitHub" });
    await waitFor(() => expect(heading).toHaveFocus());
    await user.tab();
    const connect = screen.getByRole("button", { name: "Connect GitHub CLI" });
    expect(connect).toHaveFocus();
    await user.keyboard("{Enter}");
    await expectToast("Connected to GitHub CLI as @octocat.");

    await user.click(tab("Library"));
    expect(repositoryField()).toHaveValue("acme/private");
    await user.click(
      await screen.findByRole("checkbox", { name: "pdf-tools" })
    );
    await user.click(await findAddButton());
    expect(await findSkillRow("pdf-tools")).toBeVisible();
  });

  it("looks again if the user connected before it was done", async () => {
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    const looking = gate();
    let held = true;
    renderLoadout({
      ...engine,
      async previewSource(source) {
        const found = engine.previewSource(source);

        if (held) {
          await Promise.allSettled([found, looking.waiting]);
        }

        return found;
      },
    });
    await findSkills(user, "acme/private");
    await user.click(tab("Settings"));
    await user.click(
      await screen.findByRole("button", { name: "Connect GitHub CLI" })
    );
    await expectToast("Connected to GitHub CLI as @octocat.");
    held = false;
    looking.release();
    await user.click(tab("Library"));
    expect(
      await screen.findByRole("checkbox", { name: "pdf-tools" })
    ).toBeVisible();
  });

  it("forgets a repository the user gave up on before connecting", async () => {
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    const looking = gate();
    const previewSource = vi.fn<typeof engine.previewSource>(async (source) => {
      const found = engine.previewSource(source);
      await Promise.allSettled([found, looking.waiting]);

      return found;
    });
    renderLoadout({ ...engine, previewSource });
    await findSkills(user, "acme/private");
    await user.type(repositoryField(), "-other");
    await user.click(tab("Settings"));
    await user.click(
      await screen.findByRole("button", { name: "Connect GitHub CLI" })
    );
    await expectToast("Connected to GitHub CLI as @octocat.");
    looking.release();
    await new Promise((resolve) => setTimeout(resolve));
    expect(previewSource).toHaveBeenCalledTimes(1);
  });

  it("stays as it was if the user comes back without connecting", async () => {
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkills(user, "acme/private");
    await user.click(await screen.findByRole("button", setUp));
    await user.click(tab("Library"));
    expect(repositoryField()).toHaveValue("acme/private");
    expect(screen.getByRole("button", setUp)).toBeVisible();
  });

  it("names the account that may lack access once connected", async () => {
    const { user } = await openConnected();
    await findSkills(user, "acme/missing");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn't find acme\/missing.*@octocat has access/
    );
    expect(screen.queryByRole("button", setUp)).toBeNull();
  });

  it("explains a connection that broke, in Settings too", async () => {
    const { user } = await openConnected();
    sandbox.github.rejectToken("gho_fixture");
    await findSkills(user, "acme/private");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no longer accepts.*@octocat.*try again in Settings/
    );
    await user.click(screen.getByRole("button", setUp));
    expect(screen.getByRole("heading", { name: "GitHub" })).toHaveFocus();
    expect(screen.getByText("@octocat needs attention")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });
});

it("says that the connection stopped a check partway", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    const response = await request(url, init);

    if (url.includes("/branches/")) {
      sandbox.github.rejectToken("gho_fixture");
    }

    return response;
  };
  const { user } = await openConnected();
  await showUpdates(user);
  await user.click(await screen.findByRole("button", { name: "Check now" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /couldn't use your GitHub CLI connection.*Checked 1 of 2 Skills/
  );
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  await user.click(screen.getByRole("button", setUp));
  expect(screen.getByText("@octocat needs attention")).toBeVisible();
});

it("offers one way to Settings when a limit from before also applies again", async () => {
  await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (!url.includes("/branches/")) {
      return request(url, init);
    }

    if (!new Headers(init.headers).has("authorization")) {
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "3600" },
      });
    }

    const response = await request(url, init);
    sandbox.github.rejectToken("gho_fixture");

    return response;
  };
  const engine = sandbox.launchEngine();
  await expect(engine.checkForUpdates()).rejects.toThrow(/rate limit/);
  await engine.connectGitHub();
  renderLoadout(engine);
  const user = userEvent.setup();
  await showUpdates(user);
  await user.click(await screen.findByRole("button", { name: "Check now" }));
  await screen.findByText(/couldn't use your GitHub CLI connection/);
  await user.click(screen.getByRole("button", setUp));
  await user.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByText(/Try again at/)).toBeVisible();
  expect(screen.getAllByRole("button", setUp)).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

it("says so in Settings if a check finds out while the user is there", async () => {
  await sandbox.launchEngine().connectGitHub();
  const { cli } = sandbox.account;
  const answering = gate();
  cli.readToken = async () => {
    await answering.waiting;

    return { kind: "missing" };
  };
  const { user } = await openConnected();
  await showUpdates(user);
  await user.click(await screen.findByRole("button", { name: "Check now" }));
  await user.click(tab("Settings"));
  expect(screen.getByText("Connected to GitHub CLI as @octocat")).toBeVisible();
  answering.release();
  expect(await screen.findByText("@octocat needs attention")).toBeVisible();
});

describe("an organization that requires single sign-on", () => {
  const url = "https://github.com/orgs/acme/sso?authorization_request=A";
  const reason = /acme uses SAML single sign-on\. Authorize GitHub CLI/;
  const authorize = { name: /^Authorize GitHub CLI/ };

  function requireSso(header = `required; url=${url}`) {
    sandbox.github.requireSso("acme", header);
  }

  it("says so when finding Skills, and opens the page to authorize it", async () => {
    requireSso();
    const { user } = await openConnected();
    await findSkills(user, "acme/private");
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(repositoryField()).toHaveFocus();
    expect(repositoryField()).toHaveAccessibleDescription(reason);
    await user.click(screen.getByRole("link", authorize));
    expect(sandbox.openedUrls).toEqual([url]);
    sandbox.github.authorizeSso("acme");
    await user.type(repositoryField(), "{Enter}");
    expect(
      await screen.findByRole("checkbox", { name: "pdf-tools" })
    ).toBeVisible();
  });

  it("offers no link to anywhere but GitHub", async () => {
    requireSso("required; url=https://github.com.example.org/sso");
    const { user } = await openConnected();
    await findSkills(user, "acme/private");
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(screen.queryByRole("link", authorize)).toBeNull();
  });

  it("explains an install it stopped", async () => {
    const { user } = await openConnected();
    await findSkills(user, "acme/private");
    await screen.findByRole("checkbox", { name: "pdf-tools" });
    await user.click(checkbox("pdf-tools"));
    requireSso();
    await user.click(await findAddButton());
    const row = await screen.findByRole("listitem", {
      name: "Failed to add pdf-tools",
    });
    expect(row).toHaveTextContent(reason);
    await user.click(within(row).getByRole("link", authorize));
    expect(sandbox.openedUrls).toEqual([url]);
  });

  it("lists the Skills it couldn't check, each with a way to authorize it", async () => {
    const { user } = await openConnected();
    requireSso();
    await showUpdates(user);
    await user.click(await screen.findByRole("button", { name: "Check now" }));
    const row = within(
      await screen.findByRole("region", { name: "Couldn’t check" })
    ).getByRole("listitem", { name: "slides" });
    expect(row).toHaveTextContent(reason);
    await user.click(
      within(row).getByRole("link", { name: /GitHub CLI for slides/ })
    );
    await openTool(user, "All Skills");
    const page = await openSkill(user, "slides");
    await user.click(within(page).getByRole("link", authorize));
    expect(sandbox.openedUrls).toEqual([url, url]);
  });
});
