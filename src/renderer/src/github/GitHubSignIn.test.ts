import userEvent from "@testing-library/user-event";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import {
  observeAnnouncements,
  waitForAnnouncer,
} from "../testing/announcements";
import {
  expectToast,
  findAddButton,
  findSkillRow,
  findSkills,
  tab,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const copyAndOpen = "Copy code and open GitHub";

beforeEach(async () => {
  await sandbox.installSkill("acme/slides", slidesFiles, []);
});
afterEach(() => {
  vi.useRealTimers();
});

function openLoadout(
  adapt: (engine: CoreEngine) => Partial<CoreEngine> = () => ({})
) {
  const user = userEvent.setup();
  const copyGitHubCode = vi
    .fn<() => Promise<void>>()
    .mockResolvedValue(undefined);
  const openGitHubVerification = vi
    .fn<() => Promise<void>>()
    .mockResolvedValue(undefined);
  const engine = sandbox.launchEngine();
  renderLoadout({
    ...engine,
    copyGitHubCode,
    openGitHubVerification,
    ...adapt(engine),
  });
  return {
    user,
    engine,
    copyGitHubCode,
    openGitHubVerification,
    click: async (name: string) =>
      user.click(await screen.findByRole("button", { name })),
  };
}

async function openFromSettings(...args: Parameters<typeof openLoadout>) {
  const loadout = openLoadout(...args);
  await loadout.user.click(tab("Settings"));
  await loadout.click("Sign in with GitHub");
  return loadout;
}

function findDialog() {
  return screen.findByRole("dialog", { name: "Sign in to GitHub" });
}

async function signedIn() {
  await screen.findByText(/Signed in as @octocat/, {}, { timeout: 3000 });
}

describe("signing in while adding Skills", () => {
  it("opens over the search, then runs it again once signed in", async () => {
    sandbox.github.publish("acme/private", {
      private: true,
      files: pdfToolsFiles,
    });
    sandbox.account.device.interval = 1;
    const { user, copyGitHubCode, openGitHubVerification, click } =
      openLoadout();
    await findSkills(user, "acme/private");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout can’t see acme/private. If it’s private, sign in to GitHub. If not, check the spelling."
    );
    const field = screen.getByRole("textbox", { name: "GitHub repository" });
    await user.tab();
    await user.tab();
    expect(
      screen.getByRole("button", { name: "Sign in to GitHub" })
    ).toHaveFocus();
    await user.keyboard("{Enter}");
    const dialog = within(await findDialog());
    expect(await dialog.findByLabelText("One-time code")).toHaveTextContent(
      "WDJB-MJHT"
    );
    expect(dialog.getByRole("button", { name: copyAndOpen })).toHaveFocus();
    expect(await dialog.findByText("Waiting for approval…")).toBeVisible();
    expect(
      dialog.getByText("Your search will run again by itself.")
    ).toBeVisible();
    await click(copyAndOpen);
    expect(copyGitHubCode).toHaveBeenCalledWith();
    expect(openGitHubVerification).toHaveBeenCalledWith();
    expect(
      await dialog.findByText("Code copied. Waiting for approval…")
    ).toBeVisible();

    const skill = await screen.findByRole(
      "checkbox",
      { name: "pdf-tools" },
      { timeout: 3000 }
    );
    await expectToast("Signed in to GitHub as @octocat.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field).toHaveFocus();
    expect(field).toHaveValue("acme/private");
    await user.click(skill);
    await user.click(await findAddButton());
    expect(await findSkillRow("pdf-tools")).toBeVisible();
  });

  it("returns to the problem when the user changes their mind", async () => {
    const { user, engine } = openLoadout();
    await findSkills(user, "acme/missing");
    const signIn = await screen.findByRole("button", {
      name: "Sign in to GitHub",
    });
    await user.click(signIn);
    await screen.findByText("WDJB-MJHT");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(signIn).toHaveFocus();
    expect(screen.queryByText("WDJB-MJHT")).toBeNull();
    await vi.waitFor(async () =>
      expect(await engine.getGitHubStatus()).toEqual({ kind: "signed-out" })
    );
    await user.click(signIn);
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
  });

  it.each([
    ["GitHub can't be reached", false],
    ["the keychain is locked", true],
  ])("leaves signing in on offer after %s", async (_, locked) => {
    let failing = true;
    const { user } = openLoadout((engine) => ({
      async startGitHubSignIn() {
        if (!failing) return engine.startGitHubSignIn();
        failing = false;
        if (!locked) throw new Error("GitHub is away.");
        return { kind: "unavailable", message: "Unlock your keychain." };
      },
    }));
    await findSkills(user, "acme/missing");
    const signIn = { name: "Sign in to GitHub" };
    await user.click(await screen.findByRole("button", signIn));
    expect(
      await within(await findDialog()).findByRole("alert")
    ).toHaveTextContent(locked ? "Unlock your keychain." : "GitHub is away.");
    await user.keyboard("{Escape}");
    const again = await screen.findByRole("button", signIn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "If it’s private, sign in to GitHub."
    );
    expect(
      locked
        ? screen.getByRole("textbox", { name: "GitHub repository" })
        : again
    ).toHaveFocus();
    await user.click(again);
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
  });

  it("explains both permissions when the user is already signed in", async () => {
    sandbox.account.device.interval = 1;
    const { user } = await openFromSettings();
    await signedIn();
    await user.click(tab("Library"));
    await findSkills(user, "acme/missing");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /acme\/missing.*both you and the Loadout GitHub App have access/
    );
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
  });
});

describe("the sign-in dialog", () => {
  it("starts on Cancel while it waits for a code", async () => {
    const starting = gate();
    const { user, click } = await openFromSettings((engine) => ({
      startGitHubSignIn: () => starting.waiting.then(engine.startGitHubSignIn),
    }));
    const dialog = within(await findDialog());
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    expect(
      await dialog.findByText("Getting a code from GitHub…")
    ).toBeVisible();
    expect(dialog.queryByText(/Your search will run again/)).toBeNull();
    starting.release();
    const action = await dialog.findByRole("button", { name: copyAndOpen });
    await waitFor(() => expect(action).toHaveFocus());
    await user.tab();
    expect(cancel).toHaveFocus();
    await user.tab();
    expect(action).toHaveFocus();
    await click("Cancel");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Sign in with GitHub" })
      ).toHaveFocus()
    );
  });

  it("says what to do by hand if it can't copy or open the browser", async () => {
    const { click, copyGitHubCode, openGitHubVerification } =
      await openFromSettings();
    const late = gate();
    copyGitHubCode
      .mockImplementationOnce(() =>
        late.waiting.then(() => {
          throw new Error("Unavailable");
        })
      )
      .mockRejectedValueOnce(new Error("Unavailable"));
    openGitHubVerification.mockRejectedValueOnce(new Error("Unavailable"));
    await click(copyAndOpen);
    await click(copyAndOpen);
    expect(
      await screen.findByText(
        "Select the code to copy it yourself. Open github.com/login/device in your browser."
      )
    ).toBeVisible();
    await click(copyAndOpen);
    await screen.findByText("Code copied. Waiting for approval…");
    // An earlier click failing late no longer matters.
    late.release();
    await new Promise((resolve) => setTimeout(resolve));
    expect(
      screen.getByText("Code copied. Waiting for approval…")
    ).toBeVisible();
  });

  it("offers a new code when the old one expires", async () => {
    sandbox.account.device.expires_in = 1;
    const { user } = await openFromSettings();
    await screen.findByText("WDJB-MJHT");
    expect(
      await screen.findByRole("alert", {}, { timeout: 3000 })
    ).toHaveTextContent("Your code expired.");
    expect(screen.queryByText("WDJB-MJHT")).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Get a new code" })
      ).toHaveFocus()
    );
    await user.keyboard("{Enter}");
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: copyAndOpen })).toHaveFocus()
    );
  });

  it("fills its live region only once it is open, so it is heard", async () => {
    const starting = gate();
    const { user, click } = openLoadout((engine) => ({
      startGitHubSignIn: () => starting.waiting.then(engine.startGitHubSignIn),
    }));
    await user.click(tab("Settings"));
    await screen.findByRole("button", { name: "Sign in with GitHub" });
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    await click("Sign in with GitHub");
    const region = (await findDialog()).querySelector('[aria-live="polite"]');
    expect(region).toBeEmptyDOMElement();
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    await vi.waitFor(() =>
      expect(region).toHaveTextContent("Getting a code from GitHub…")
    );
  });

  it("keeps the keyboard in the dialog while it gets another code", async () => {
    const starting = gate();
    let first = true;
    const { click } = await openFromSettings((engine) => ({
      async startGitHubSignIn() {
        if (first) {
          first = false;
          throw new Error("GitHub is away.");
        }
        await starting.waiting;
        return engine.startGitHubSignIn();
      },
    }));
    await click("Try again");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus()
    );
    starting.release();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: copyAndOpen })).toHaveFocus()
    );
  });

  it("lets the user try again after GitHub refuses", async () => {
    sandbox.account.device.interval = 1;
    sandbox.account.replies.push({ error: "access_denied" });
    const { click } = await openFromSettings();
    expect(
      await screen.findByRole("alert", {}, { timeout: 3000 })
    ).toHaveTextContent("GitHub sign-in was denied. You can try again.");
    await click("Try again");
    await signedIn();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels a pending sign-in when Loadout closes", async () => {
    const { engine } = await openFromSettings();
    await screen.findByText("WDJB-MJHT");
    expect(await engine.getGitHubStatus()).toMatchObject({ kind: "pending" });
    cleanup();
    await vi.waitFor(async () =>
      expect(await engine.getGitHubStatus()).toEqual({ kind: "signed-out" })
    );
  });
});

describe("GitHub in Settings", () => {
  it("signs in and out, saying so once", async () => {
    sandbox.account.device.interval = 1;
    const { user, click } = openLoadout();
    await user.click(tab("Settings"));
    const github = within(screen.getByRole("region", { name: "GitHub" }));
    expect(await github.findByText("Not signed in")).toBeVisible();
    expect(github.getByText(/60 to 5,000 an hour/)).toBeVisible();
    await click("Sign in with GitHub");
    await signedIn();
    const signOut = github.getByRole("button", { name: "Sign out" });
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    await user.click(signOut);
    expect(await github.findByText("Not signed in")).toBeVisible();
    expect(
      github.getByRole("button", { name: "Sign in with GitHub" })
    ).toHaveFocus();
    expect(await sandbox.account.secretStore.read()).toBeUndefined();
    await waitFor(() =>
      expect(messages).toEqual(["Signing out…", "Signed out of GitHub."])
    );
  });

  it("notices an expired session when Loadout regains focus after sleep", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    await engine.startGitHubSignIn();
    vi.setSystemTime(Date.now() + 5000);
    await engine.pollGitHubSignIn();
    const { user } = openLoadout();
    await user.click(tab("Settings"));
    await signedIn();
    vi.setSystemTime(Date.now() + 28800000);
    await fireEvent.focus(window);
    await signedIn();
    vi.setSystemTime(Date.now() + 15897600000);
    await fireEvent.focus(window);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your GitHub sign-in ended. Sign in again to use private repositories."
    );
    expect(screen.getByText("Not signed in")).toBeVisible();
  });

  it("asks for a new sign-in after GitHub takes access away", async () => {
    sandbox.account.device.interval = 1;
    const { user } = await openFromSettings();
    await signedIn();
    sandbox.github.revokeAccess();
    await user.click(tab("Library"));
    await findSkills(user, "acme/private");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Sign in again in Settings/
    );
    await user.click(tab("Settings"));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/sign-in ended/)
    );
    expect(
      screen.getByRole("button", { name: "Sign in with GitHub" })
    ).toBeEnabled();
  });
});
