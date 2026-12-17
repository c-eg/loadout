import userEvent from "@testing-library/user-event";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import { renderLoadout } from "../testing/render-loadout";
import { waitForSwitch } from "../testing/loadout-queries";

const sandbox = useCoreSandbox();

async function openSettings() {
  const user = userEvent.setup();
  const copyGitHubCode = vi
    .fn<() => Promise<void>>()
    .mockResolvedValue(undefined);
  const openGitHubVerification = vi
    .fn<() => Promise<void>>()
    .mockResolvedValue(undefined);
  const engine = sandbox.launchEngine();
  renderLoadout({ ...engine, copyGitHubCode, openGitHubVerification });
  const click = async (name: string) =>
    user.click(await screen.findByRole("button", { name }));
  await click("Settings");
  return { user, click, engine, copyGitHubCode, openGitHubVerification };
}

it("offers System, Light and Dark in Settings and restores the last selection", async () => {
  const { user, click } = await openSettings();
  const select = async (name: string) => {
    const option = await screen.findByRole("radio", { name });
    await waitFor(() => expect(option).toBeEnabled());
    await user.click(option);
    expect(option).toBeChecked();
  };
  expect(await screen.findByRole("radio", { name: "System" })).toBeChecked();
  await select("Light");
  await click("Library");
  expect(
    screen.queryByRole("radio", { name: "Light" })
  ).not.toBeInTheDocument();
  await click("Settings");
  expect(await screen.findByRole("radio", { name: "Light" })).toBeChecked();
  await select("Dark");
  await select("System");
  await waitFor(() =>
    expect(screen.getByRole("radio", { name: "Dark" })).toBeEnabled()
  );
});

it("restores the saved Appearance and explains a failed change", async () => {
  const user = userEvent.setup();
  renderLoadout({
    ...sandbox.launchEngine(),
    async setAppearance() {
      throw new Error("Disk full.");
    },
  });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(await screen.findByRole("radio", { name: "Dark" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Disk full/);
  expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Dark" })).toBeEnabled();
});

it("loads Appearance and update settings again when Settings is shown after a failed read", async () => {
  const user = userEvent.setup();
  const engine = sandbox.launchEngine();
  let reachable = false;
  const unlessReachable =
    <T>(read: () => Promise<T>) =>
    async () => {
      if (!reachable) throw new Error("Disk busy.");
      return read();
    };
  renderLoadout({
    ...engine,
    getAppearance: unlessReachable(engine.getAppearance),
    getUpdateSettings: unlessReachable(engine.getUpdateSettings),
  });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
  reachable = true;
  await user.click(screen.getByRole("button", { name: "Library" }));
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(await screen.findByRole("radio", { name: "System" })).toBeChecked();
  expect(
    await screen.findByRole("combobox", { name: "Update check frequency" })
  ).toHaveDisplayValue("Daily");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("explains automatic updates and saves the frequency and opt-in in Settings", async () => {
  const { user, click } = await openSettings();
  const frequency = await screen.findByRole("combobox", {
    name: "Update check frequency",
  });
  expect(frequency).toHaveDisplayValue("Daily");
  const toggle = screen.getByRole("switch", { name: "Auto-apply updates" });
  expect(toggle).not.toBeChecked();
  expect(toggle).toHaveAccessibleDescription(
    /automatically.*Library.*managed.*enabled Targets.*skip.*Modified/i
  );
  for (const label of ["Manual", "Every 6 hours"]) {
    await user.selectOptions(frequency, label);
    await waitFor(() => expect(frequency).toHaveDisplayValue(label));
  }
  await user.click(toggle);
  await waitForSwitch("Auto-apply updates", "on");
  await click("Library");
  await click("Settings");
  expect(
    await screen.findByRole("combobox", { name: "Update check frequency" })
  ).toHaveDisplayValue("Every 6 hours");
  expect(
    screen.getByRole("switch", { name: "Auto-apply updates" })
  ).toBeChecked();
});

it("keeps auto-apply off if the setting can't be saved", async () => {
  const user = userEvent.setup();
  renderLoadout({
    ...sandbox.launchEngine(),
    async setUpdateSettings() {
      throw new Error("Disk full.");
    },
  });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const toggle = await screen.findByRole("switch", {
    name: "Auto-apply updates",
  });
  await user.click(toggle);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Disk full/);
  expect(toggle).not.toBeChecked();
  expect(toggle).toBeEnabled();
});

describe("GitHub in Settings", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("refreshes an expired account when Settings regains focus after sleep", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    await engine.startGitHubSignIn();
    vi.setSystemTime(Date.now() + 5000);
    await engine.pollGitHubSignIn();
    await openSettings();
    expect(await screen.findByText(/Signed in as @octocat/)).toBeVisible();
    vi.setSystemTime(Date.now() + 28800000);
    await fireEvent.focus(window);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Sign in again/);
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument();
  });
  it("prompts for a new sign-in after GitHub revokes access", async () => {
    sandbox.account.device.interval = 1;
    const { click, user } = await openSettings();
    await click("Sign in with GitHub");
    await screen.findByText(/Signed in as @octocat/, {}, { timeout: 3000 });
    sandbox.github.revokeAccess();
    await click("Library");
    await click("Add your first Skill");
    await user.type(
      screen.getByRole("textbox", { name: "GitHub repository" }),
      "acme/private"
    );
    await click("Find Skill");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Sign in again in Settings/
    );
    await click("Settings");
    expect(await screen.findByRole("alert")).toHaveTextContent(/revoked/);
    expect(
      screen.getByRole("button", { name: "Sign in with GitHub" })
    ).toBeEnabled();
  });
  it("stops waiting and clears the code on cancel", async () => {
    const { click } = await openSettings();
    await click("Sign in with GitHub");
    await click("Cancel");
    expect(await screen.findByText(/sign-in cancelled/i)).toBeVisible();
    expect(screen.queryByText("WDJB-MJHT")).not.toBeInTheDocument();
    await click("Sign in with GitHub");
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
  });

  it("cancels a pending sign-in when Loadout closes", async () => {
    const { click, engine } = await openSettings();
    await click("Sign in with GitHub");
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
    expect(await engine.getGitHubStatus()).toMatchObject({ kind: "pending" });
    cleanup();
    await vi.waitFor(async () =>
      expect(await engine.getGitHubStatus()).toEqual({ kind: "signed-out" })
    );
  });
  it("clears an expired code and offers a new sign-in", async () => {
    sandbox.account.device.expires_in = 1;
    const { click } = await openSettings();
    await click("Sign in with GitHub");
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
    expect(
      await screen.findByRole("alert", {}, { timeout: 3000 })
    ).toHaveTextContent(/code expired/i);
    expect(screen.queryByText("WDJB-MJHT")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sign in with GitHub" })
    ).toBeEnabled();
  });
  it("shows and copies the code, opens GitHub, installs a private Skill and signs out", async () => {
    sandbox.github.publish("acme/private", {
      private: true,
      files: pdfToolsFiles,
    });
    sandbox.account.device.interval = 1;
    const { user, click, copyGitHubCode, openGitHubVerification } =
      await openSettings();
    await click("Sign in with GitHub");
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
    await click("Copy code");
    expect(copyGitHubCode).toHaveBeenCalledWith();
    await click("Open GitHub in browser");
    expect(openGitHubVerification).toHaveBeenCalledWith();
    expect(
      await screen.findByText(/Signed in as @octocat/, {}, { timeout: 3000 })
    ).toBeVisible();
    expect(screen.queryByText("WDJB-MJHT")).not.toBeInTheDocument();
    await click("Library");
    await click("Add your first Skill");
    await user.type(
      screen.getByRole("textbox", { name: "GitHub repository" }),
      "acme/private"
    );
    await click("Find Skill");
    await click("Add to Library");
    expect(
      await screen.findByRole("listitem", { name: "pdf-tools" })
    ).toBeVisible();
    await click("Settings");
    await click("Sign out");
    expect(
      await screen.findByRole("button", { name: "Sign in with GitHub" })
    ).toBeEnabled();
    expect(await sandbox.account.secretStore.read()).toBeUndefined();
  });
});
