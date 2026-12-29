import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import { slidesFiles } from "../../../core/testing/skill-fixtures";
import {
  observeAnnouncements,
  waitForAnnouncer,
} from "../testing/announcements";
import { expectToast, tab } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const loginCommand = "gh auth login --hostname github.com";
const connected = "Connected to GitHub CLI as @octocat";

beforeEach(async () => {
  await sandbox.installSkill("acme/slides", slidesFiles, []);
});

function button(name: string) {
  return gitHub().getByRole("button", { name });
}

function gitHub() {
  return within(screen.getByRole("region", { name: "GitHub" }));
}

async function openSettings(
  adapt: (engine: CoreEngine) => Partial<CoreEngine> = () => ({})
) {
  const user = userEvent.setup();
  const copyGitHubLoginCommand = vi
    .fn<() => Promise<void>>()
    .mockResolvedValue(undefined);
  const engine = sandbox.launchEngine();
  renderLoadout({ ...engine, copyGitHubLoginCommand, ...adapt(engine) });
  await user.click(tab("Settings"));
  await gitHub().findByRole("button");
  await waitForAnnouncer();

  return {
    user,
    engine,
    copyGitHubLoginCommand,
    messages: observeAnnouncements(),
    click: async (name: string) =>
      user.click(await gitHub().findByRole("button", { name })),
  };
}

async function breakConnection() {
  const engine = sandbox.launchEngine();
  await engine.connectGitHub();
  sandbox.account.cli.problem = { kind: "account-missing" };
}

describe("connecting in Settings", () => {
  it("says what it is for, and leaves GitHub CLI alone until asked", async () => {
    await openSettings();
    expect(gitHub().getByText("Not connected")).toBeVisible();
    expect(
      gitHub().getByText(/GitHub CLI 2\.40 or later.*private.*60 to 5,000/)
    ).toBeVisible();
    await fireEvent.focus(window);
    expect(sandbox.account.cli.calls).toEqual([]);
  });

  it("connects and disconnects with the keyboard, saying so once", async () => {
    const pending = gate();
    const { user, messages } = await openSettings((engine) => ({
      connectGitHub: () => pending.waiting.then(engine.connectGitHub),
    }));
    button("Connect GitHub CLI").focus();
    await user.keyboard("{Enter}");
    const working = button("Connecting…");
    expect(working).toHaveFocus();
    expect(working).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    pending.release();
    expect(await gitHub().findByText(connected)).toBeVisible();
    await expectToast(`${connected}.`);
    // By name too, because that is how Loadout asks from now on.
    expect(sandbox.account.cli.calls).toEqual([undefined, "octocat"]);
    expect(button("Disconnect")).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(await gitHub().findByText("Not connected")).toBeVisible();
    expect(button("Connect GitHub CLI")).toHaveFocus();
    expect(screen.queryByText(`${connected}.`)).toBeNull();
    await waitFor(() =>
      expect(messages).toEqual([
        "Connecting to GitHub CLI…",
        "Disconnecting…",
        "Disconnected from GitHub CLI.",
      ])
    );
  });

  it("stays connected after a restart", async () => {
    await sandbox.launchEngine().connectGitHub();
    await openSettings();
    expect(gitHub().getByText(connected)).toBeVisible();
    expect(gitHub().queryByRole("button", { name: /Connect/ })).toBeNull();
  });

  it("explains a failure and lets the user try again", async () => {
    const { cli } = sandbox.account;
    cli.problem = { kind: "failed" };
    const { click } = await openSettings();
    await click("Connect GitHub CLI");
    expect(await gitHub().findByRole("alert")).toHaveTextContent(
      "GitHub CLI couldn't get a token."
    );
    expect(button("Connect GitHub CLI")).toHaveFocus();
    cli.problem = undefined;
    await click("Connect GitHub CLI");
    await gitHub().findByText(connected);
    expect(gitHub().queryByRole("alert")).toBeNull();
  });

  it("reads a connection again that it couldn't at first", async () => {
    let failing = true;
    const { click } = await openSettings((engine) => ({
      async getGitHubStatus() {
        if (failing) {
          throw new Error("Disk busy.");
        }

        return engine.getGitHubStatus();
      },
    }));
    expect(gitHub().getByRole("alert")).toHaveTextContent("Disk busy.");
    expect(gitHub().queryByText("Not connected")).toBeNull();
    failing = false;
    await click("Try again");
    await waitFor(() => expect(button("Connect GitHub CLI")).toHaveFocus());
  });

  it("has nothing to connect while a launch uses test data", async () => {
    const user = userEvent.setup();
    renderLoadout({
      ...sandbox.launchEngine(),
      getGitHubStatus: async () => ({ kind: "unavailable" }),
    });
    await user.click(tab("Settings"));
    expect(await gitHub().findByText(/uses test data/)).toBeVisible();
    expect(gitHub().queryByRole("button")).toBeNull();
  });
});

describe("setting up GitHub CLI", () => {
  it("shows how to install and sign in, until it works", async () => {
    const { cli } = sandbox.account;
    cli.problem = { kind: "missing" };
    const { user, click, messages, copyGitHubLoginCommand } =
      await openSettings();
    await click("Connect GitHub CLI");
    const title = "Loadout can’t find GitHub CLI";
    expect(await gitHub().findByText(title)).toBeVisible();
    expect(gitHub().getByText(/version 2\.40 or later/)).toBeVisible();
    expect(gitHub().getByText(loginCommand)).toBeVisible();
    const again = button("Try again");
    expect(again).toHaveFocus();
    await user.tab({ shift: true });
    expect(button("Copy command")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(copyGitHubLoginCommand).toHaveBeenCalledTimes(1);
    await expectToast("Command copied.");
    await user.tab({ shift: true });
    const link = gitHub().getByRole("link", { name: /cli\.github\.com/ });
    expect(link).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(sandbox.openedUrls).toEqual(["https://cli.github.com/"]);

    // Coming back from the terminal doesn't lose the steps, or ask by itself.
    await fireEvent.focus(window);
    expect(cli.calls).toHaveLength(1);
    again.focus();
    await user.keyboard("{Enter}");
    expect(await gitHub().findByRole("button", { name: "Try again" })).toBe(
      again
    );
    expect(cli.calls).toHaveLength(2);
    expect(again).toHaveFocus();
    await waitFor(() =>
      expect(messages).toEqual([
        "Connecting to GitHub CLI…",
        `${title}.`,
        "Connecting to GitHub CLI…",
        `${title}.`,
      ])
    );
    cli.problem = undefined;
    await user.keyboard("{Enter}");
    expect(await gitHub().findByText(connected)).toBeVisible();
    expect(button("Disconnect")).toHaveFocus();
  });

  it("names the version that is too old", async () => {
    sandbox.account.cli.problem = { kind: "outdated", version: "2.39.2" };
    const { click } = await openSettings();
    await click("Connect GitHub CLI");
    expect(
      await gitHub().findByText("GitHub CLI 2.39.2 is too old")
    ).toBeVisible();
    expect(gitHub().getByText(/version 2\.40 or later/)).toBeVisible();
    expect(
      gitHub().getByRole("link", { name: /cli\.github\.com/ })
    ).toBeVisible();
    expect(gitHub().queryByText(loginCommand)).toBeNull();
    expect(button("Try again")).toBeEnabled();
  });

  it("only asks for a sign-in if that is all it needs", async () => {
    sandbox.account.cli.tokens.clear();
    const { click } = await openSettings();
    await click("Connect GitHub CLI");
    await gitHub().findByText("GitHub CLI isn’t signed in to github.com");
    expect(gitHub().getByText(loginCommand)).toBeVisible();
    expect(gitHub().queryByRole("link")).toBeNull();
    sandbox.account.cli.problem = { kind: "failed" };
    await click("Try again");
    expect(await gitHub().findByRole("alert")).toHaveTextContent(
      "couldn't get a token"
    );
    expect(gitHub().getByText(loginCommand)).toBeVisible();
  });

  it("says so if it can't copy the command or open the page", async () => {
    sandbox.account.cli.problem = { kind: "missing" };
    const { user, click, copyGitHubLoginCommand } = await openSettings(() => ({
      openGitHubPage: async () => {
        throw new Error("No browser.");
      },
    }));
    copyGitHubLoginCommand.mockRejectedValueOnce(new Error("Unavailable"));
    await click("Connect GitHub CLI");
    await click("Copy command");
    const toasts = within(
      await screen.findByRole("region", { name: "Notifications" })
    );
    expect(
      await toasts.findByText(
        "Loadout couldn't copy the command. Select it to copy it yourself."
      )
    ).toBeVisible();
    await user.click(gitHub().getByRole("link"));
    expect(
      await toasts.findByText("Loadout couldn't open that page: No browser.")
    ).toBeVisible();
  });
});

describe("a connection that needs attention", () => {
  it("keeps the account, says what is wrong and recovers with Try again", async () => {
    await breakConnection();
    const { user, engine, messages } = await openSettings();
    // Nothing has needed the account since Loadout opened.
    expect(gitHub().getByText(connected)).toBeVisible();
    await expect(engine.previewSource("acme/slides")).rejects.toThrow(
      /@octocat/
    );
    expect(await gitHub().findByText("@octocat needs attention")).toBeVisible();
    const alert = gitHub().getByRole("alert");
    expect(alert).toHaveTextContent(/can't sign in as @octocat/);

    button("Try again").focus();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(messages).toEqual([
        "Connecting to GitHub CLI…",
        "@octocat still needs attention.",
      ])
    );
    expect(button("Try again")).toHaveFocus();
    expect(alert).toBeVisible();

    sandbox.account.cli.problem = undefined;
    await user.keyboard("{Enter}");
    await expectToast(`${connected}.`);
    expect(gitHub().getByText(connected)).toBeVisible();
    expect(gitHub().queryByRole("alert")).toBeNull();
    expect(button("Disconnect")).toHaveFocus();
  });

  it("gives the command to copy if signing in again can fix it", async () => {
    await breakConnection();
    const { click, engine, copyGitHubLoginCommand } = await openSettings();
    await engine.retryGitHub();
    const alert = within(await gitHub().findByRole("alert"));
    expect(alert.getByText(loginCommand)).toBeVisible();
    await click("Copy command");
    expect(copyGitHubLoginCommand).toHaveBeenCalledTimes(1);
    await expectToast("Command copied.");

    sandbox.account.cli.problem = { kind: "missing" };
    await click("Try again");
    await alert.findByText(/can't find GitHub CLI/);
    expect(gitHub().queryByText(loginCommand)).toBeNull();
    expect(gitHub().queryByRole("button", { name: "Copy command" })).toBeNull();
  });

  it("shows even if Loadout finds out before Settings has opened", async () => {
    await breakConnection();
    const engine = sandbox.launchEngine();
    const opening = gate();
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      async getGitHubStatus() {
        const status = await engine.getGitHubStatus();
        await opening.waiting;

        return status;
      },
    });
    await user.click(tab("Settings"));
    await engine.retryGitHub();
    opening.release();
    await new Promise((resolve) => setTimeout(resolve));
    expect(gitHub().getByText("@octocat needs attention")).toBeVisible();
  });

  it("can be disconnected while a retry waits for GitHub CLI", async () => {
    await breakConnection();
    const pending = gate();
    const { user, engine, click } = await openSettings((actual) => ({
      retryGitHub: () => pending.waiting.then(actual.retryGitHub),
    }));
    await engine.retryGitHub();
    await click("Try again");
    expect(button("Trying again…")).toHaveAttribute("aria-disabled", "true");
    await click("Disconnect");
    expect(await gitHub().findByText("Not connected")).toBeVisible();
    pending.release();
    await new Promise((resolve) => setTimeout(resolve));
    expect(gitHub().getByText("Not connected")).toBeVisible();
    await user.click(button("Connect GitHub CLI"));
    expect(await engine.getGitHubStatus()).toEqual({ kind: "disconnected" });
  });

  it("stays as it was if it can't be disconnected", async () => {
    await sandbox.launchEngine().connectGitHub();
    const { click } = await openSettings(() => ({
      disconnectGitHub: async () => {
        throw new Error("Disk full.");
      },
    }));
    await click("Disconnect");
    expect(await gitHub().findByRole("alert")).toHaveTextContent("Disk full.");
    expect(gitHub().getByText(connected)).toBeVisible();
    // Looking again doesn't answer what went wrong.
    await fireEvent.focus(window);
    await new Promise((resolve) => setTimeout(resolve));
    expect(gitHub().getByRole("alert")).toHaveTextContent("Disk full.");
    expect(button("Disconnect")).toHaveFocus();
  });
});
