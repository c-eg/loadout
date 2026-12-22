import userEvent from "@testing-library/user-event";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import type { LoadoutBridge } from "../../../shared/loadout-bridge";
import { renderLoadout } from "../testing/render-loadout";
import {
  expectToast,
  findSkill,
  reviewInstallation,
  waitForSwitch,
} from "../testing/loadout-queries";
import {
  observeAnnouncements,
  politeRegion,
  waitForAnnouncer,
} from "../testing/announcements";

const sandbox = useCoreSandbox();

it("saves independent Windows switches with the keyboard and keeps focus", async () => {
  const user = userEvent.setup();
  const open = async () => {
    renderLoadout({ ...sandbox.launchEngine(), platform: "win32" });
    await user.click(screen.getByRole("button", { name: "Settings" }));
    return within(await screen.findByRole("region", { name: "General" }));
  };
  const general = await open();
  const names = [
    "Start Loadout with Windows",
    "Minimise to tray",
    "Close to tray",
  ];
  for (const name of names) {
    const control = await general.findByRole("switch", { name });
    expect(control).not.toBeChecked();
    control.focus();
    await user.keyboard(" ");
    await waitFor(() => expect(control).toBeChecked());
    expect(control).toHaveFocus();
  }
  await user.click(general.getByRole("switch", { name: names[1] }));
  await waitFor(() =>
    expect(general.getByRole("switch", { name: names[1] })).not.toBeChecked()
  );
  cleanup();
  const restored = await open();
  expect(await restored.findByRole("switch", { name: names[0] })).toBeChecked();
  expect(restored.getByRole("switch", { name: names[1] })).not.toBeChecked();
  expect(restored.getByRole("switch", { name: names[2] })).toBeChecked();
});

it("keeps Windows switches focusable through a failed save and announces the retry", async () => {
  const user = userEvent.setup();
  const engine = sandbox.launchEngine();
  const pending = gate();
  let writable = false;
  renderLoadout({
    ...engine,
    platform: "win32",
    async setWindowSettings(next) {
      await pending.waiting;
      if (!writable) throw new Error("Disk full.");
      await engine.setWindowSettings(next);
    },
  });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const close = await screen.findByRole("switch", { name: "Close to tray" });
  const minimise = screen.getByRole("switch", { name: "Minimise to tray" });
  await waitForAnnouncer();
  const messages = observeAnnouncements();
  await user.click(close);
  expect(close).toHaveFocus();
  expect(close).not.toBeChecked();
  await user.click(minimise);
  expect(minimise).toHaveAttribute("aria-disabled", "true");
  pending.release();
  expect(await screen.findByRole("alert")).toHaveTextContent("Disk full.");
  expect(minimise).toHaveFocus();
  expect(minimise).not.toBeChecked();
  writable = true;
  await user.click(close);
  await waitForSwitch("Close to tray", "on");
  expect(close).toHaveFocus();
  expect(screen.queryByRole("alert")).toBeNull();
  await waitFor(() => expect(messages).toEqual(["Close to tray enabled."]));
});

it("explains how to stop sign-in launches if the profile cannot be written", async () => {
  const engine = sandbox.launchEngine();
  await engine.setWindowSettings({
    startWithWindows: true,
    minimiseToTray: false,
    closeToTray: false,
  });
  renderLoadout({
    ...engine,
    platform: "win32",
    async setWindowSettings() {
      throw new Error("Folder conflict.");
    },
  });
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const startup = await screen.findByRole("switch", {
    name: "Start Loadout with Windows",
  });
  await user.click(startup);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /Folder conflict.*Startup apps/
  );
  expect(startup).toBeChecked();
});

it.each(["darwin", "linux"] as const)(
  "omits General on %s",
  async (platform) => {
    renderLoadout({ ...sandbox.launchEngine(), platform });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("heading", { name: "Appearance" });
    expect(screen.queryByRole("region", { name: "General" })).toBeNull();
  }
);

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
  const appearance = within(screen.getByRole("region", { name: "Appearance" }));
  const theme = await appearance.findByRole("radiogroup", { name: "Theme" });
  expect(appearance.getByRole("group", { name: "Zoom" })).toBeVisible();
  const select = async (name: string) => {
    const option = await screen.findByRole("radio", { name });
    await waitFor(() => expect(option).toBeEnabled());
    await user.click(option);
    expect(option).toBeChecked();
  };
  expect(within(theme).getByRole("radio", { name: "System" })).toBeChecked();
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

it("announces the current zoom once and keeps focus when the window resizes", async () => {
  const user = userEvent.setup();
  let factor = 1;
  renderLoadout({
    ...sandbox.launchEngine(),
    getZoomFactor: () => factor,
  });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const zoom = screen.getByRole("group", { name: "Zoom" });
  expect(zoom).toHaveAccessibleDescription("100%");
  const zoomIn = await screen.findByRole("button", { name: "Zoom in" });
  zoomIn.focus();
  await waitForAnnouncer();
  const messages = observeAnnouncements();
  factor = 1.2;
  await fireEvent(window, new Event("resize"));
  await fireEvent(window, new Event("resize"));
  expect(zoomIn).toHaveFocus();
  expect(zoom).toHaveAccessibleDescription("120%");
  await waitFor(() => expect(messages).toEqual(["Zoom 120%."]));
});

it("keeps zoom controls focusable during a change and allows retry after failure", async () => {
  const user = userEvent.setup();
  const pending = gate();
  const changeZoom = vi
    .fn<LoadoutBridge["changeZoom"]>()
    .mockResolvedValue(undefined)
    .mockImplementationOnce(async () => {
      await pending.waiting;
      throw new Error("Window unavailable.");
    });
  renderLoadout({ ...sandbox.launchEngine(), changeZoom });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const zoomIn = await screen.findByRole("button", { name: "Zoom in" });
  await user.click(zoomIn);
  expect(zoomIn).toHaveFocus();
  expect(zoomIn).toHaveAttribute("aria-disabled", "true");
  await user.keyboard("{Enter}");
  expect(changeZoom).toHaveBeenCalledTimes(1);
  pending.release();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Window unavailable."
  );
  expect(zoomIn).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(changeZoom).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).toBeNull();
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
  const dark = await screen.findByRole("radio", { name: "Dark" });
  await waitForAnnouncer();
  const messages = observeAnnouncements();
  await user.click(dark);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Disk full/);
  expect(messages).toEqual([]);
  expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Dark" })).toBeEnabled();
});

// Assistive technology can change a control without focusing it first.
it("doesn't scroll to another focused element when a change fails", async () => {
  const user = userEvent.setup();
  renderLoadout({
    ...sandbox.launchEngine(),
    async setAppearance() {
      throw new Error("Disk full.");
    },
  });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const dark = await screen.findByRole("radio", { name: "Dark" });
  const zoomIn = await screen.findByRole("button", { name: "Zoom in" });
  zoomIn.scrollIntoView = vi.fn<Element["scrollIntoView"]>();
  zoomIn.focus();
  await fireEvent.click(dark);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Disk full/);
  expect(zoomIn).toHaveFocus();
  expect(zoomIn.scrollIntoView).not.toHaveBeenCalled();
});

it("loads every preference again when Settings is shown after a failed read", async () => {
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
    platform: "win32",
    getWindowSettings: unlessReachable(engine.getWindowSettings),
    getAppearance: unlessReachable(engine.getAppearance),
    getUpdateSettings: unlessReachable(engine.getUpdateSettings),
  });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(3));
  reachable = true;
  await user.click(screen.getByRole("button", { name: "Library" }));
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(await screen.findByRole("radio", { name: "System" })).toBeChecked();
  expect(
    await screen.findByRole("combobox", { name: "Update check frequency" })
  ).toHaveDisplayValue("Daily");
  expect(
    await screen.findByRole("switch", { name: "Close to tray" })
  ).not.toBeChecked();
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
  expect(screen.getByText("Current behaviour")).toBeVisible();
  expect(
    screen.getByText("Check daily and let me apply updates")
  ).toBeVisible();
  expect(toggle).toHaveAccessibleDescription(
    /^If enabled, Loadout automatically updates your Library and the copies it manages for your AI tools\. It skips Modified copies/
  );
  const dark = await screen.findByRole("radio", { name: "Dark" });
  await waitForAnnouncer();
  const messages = observeAnnouncements();
  await user.click(dark);
  await waitFor(() =>
    expect(politeRegion()).toHaveTextContent("Theme saved. Dark.")
  );
  for (const label of ["Manual", "Every 6 hours"]) {
    await user.selectOptions(frequency, label);
    await waitFor(() => expect(frequency).toHaveDisplayValue(label));
  }
  await user.click(toggle);
  await waitForSwitch("Auto-apply updates", "on");
  expect(toggle).toHaveAccessibleDescription(
    /^Loadout automatically updates your Library and the copies it manages for your AI tools\. It skips Modified copies/
  );
  expect(messages).toEqual([
    "Theme saved. Dark.",
    "Update check frequency saved. Manual.",
    "Update check frequency saved. Every 6 hours.",
    "Auto-apply updates enabled.",
  ]);
  expect(screen.queryByRole("status")).toBeNull();
  await click("Library");
  await click("Settings");
  expect(
    await screen.findByRole("combobox", { name: "Update check frequency" })
  ).toHaveDisplayValue("Every 6 hours");
  expect(
    screen.getByRole("switch", { name: "Auto-apply updates" })
  ).toBeChecked();
});

it.each([
  [
    "Manual",
    "Check only when I ask and let me apply updates",
    "When I check, apply eligible updates automatically",
  ],
  [
    "Every 6 hours",
    "Check every 6 hours and let me apply updates",
    "Check every 6 hours and apply eligible updates automatically",
  ],
  [
    "Daily",
    "Check daily and let me apply updates",
    "Check daily and apply eligible updates automatically",
  ],
])(
  "explains %s Skill checks with both saved auto-apply choices after reload",
  async (label, off, on) => {
    const { user } = await openSettings();
    const frequency = { name: "Update check frequency" };
    const toggle = { name: "Auto-apply updates" };
    const selector = await screen.findByRole("combobox", frequency);
    if (label !== "Daily") await user.selectOptions(selector, label);
    expect(await screen.findByText(off)).toBeVisible();

    cleanup();
    const reopened = await openSettings();
    expect(await screen.findByRole("combobox", frequency)).toHaveDisplayValue(
      label
    );
    expect(screen.getByText(off)).toBeVisible();
    await reopened.user.click(screen.getByRole("switch", toggle));
    expect(await screen.findByText(on)).toBeVisible();

    cleanup();
    await openSettings();
    expect(await screen.findByRole("combobox", frequency)).toHaveDisplayValue(
      label
    );
    expect(screen.getByRole("switch", toggle)).toBeChecked();
    expect(screen.getByText(on)).toBeVisible();
  }
);

it.each(["frequency", "auto-apply"])(
  "keeps the saved Skill update behaviour while a %s save is pending or fails, then allows retry",
  async (setting) => {
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    const pending = gate();
    let writable = false;
    renderLoadout({
      ...engine,
      async setUpdateSettings(next) {
        await pending.waiting;
        if (!writable) throw new Error("Disk full.");
        return engine.setUpdateSettings(next);
      },
    });
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const frequency = await screen.findByRole("combobox", {
      name: "Update check frequency",
    });
    const toggle = screen.getByRole("switch", { name: "Auto-apply updates" });
    const control = setting === "frequency" ? frequency : toggle;
    const change = () =>
      setting === "frequency"
        ? user.selectOptions(frequency, "Manual")
        : user.click(toggle);
    const expectSaved = () => {
      expect(frequency).toHaveDisplayValue("Daily");
      expect(toggle).not.toBeChecked();
      expect(control).toHaveFocus();
      expect(
        screen.getByText("Check daily and let me apply updates")
      ).toBeVisible();
    };
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    await change();
    expect(control).toHaveAttribute("aria-disabled", "true");
    expectSaved();
    pending.release();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Disk full/);
    expectSaved();
    expect(messages).toEqual([]);

    writable = true;
    await change();
    expect(
      await screen.findByText(
        setting === "frequency"
          ? "Check only when I ask and let me apply updates"
          : "Check daily and apply eligible updates automatically"
      )
    ).toBeVisible();
    expect(control).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(messages).toHaveLength(1);
  }
);

function findLookupSignIn() {
  return screen.findByRole("button", { name: /sign in through Settings/i });
}

describe("GitHub sign-in after a failed lookup", () => {
  it("keeps the failed Source available for correction when sign-in is cancelled", async () => {
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkill(user, "acme/missing");
    await user.click(await findLookupSignIn());
    await screen.findByRole("button", { name: "Copy code" });
    sandbox.github.publish("acme/missing", { files: pdfToolsFiles });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await expectToast("Sign-in cancelled.");
    await user.click(screen.getByRole("button", { name: "Library" }));
    const input = screen.getByRole("textbox", { name: "GitHub repository" });
    expect(input).toHaveValue("acme/missing");
    expect(input).toHaveAccessibleDescription(
      /check the owner and repository name/i
    );
    expect(
      screen.getByRole("button", { name: /sign in through Settings/i })
    ).toBeVisible();
    expect(sandbox.github.branchRequests).toHaveLength(0);
  });

  it("explains account and app permissions for a missing Source while signed in", async () => {
    sandbox.account.device.interval = 1;
    const { click, user } = await openSettings();
    await click("Sign in with GitHub");
    await screen.findByText(/Signed in as @octocat/, {}, { timeout: 3000 });
    await click("Library");
    await findSkill(user, "acme/missing");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /acme\/missing.*owner and repository name.*both you and the Loadout GitHub App have access/i
    );
    expect(screen.getByRole("textbox")).toHaveFocus();
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
  });

  it("returns to the failed Source after GitHub sign-in and waits for an explicit retry", async () => {
    sandbox.github.publish("acme/private", {
      private: true,
      files: pdfToolsFiles,
    });
    sandbox.account.device.interval = 1;
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    renderLoadout(engine);
    await findSkill(user, "acme/private");
    const problem = await screen.findByRole("alert");
    const input = screen.getByRole("textbox", { name: "GitHub repository" });
    await user.tab();
    await user.tab();
    expect(
      within(problem).getByRole("button", { name: /sign in through Settings/i })
    ).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("heading", { name: "GitHub" })
    ).toHaveFocus();
    await screen.findByRole("button", { name: "Copy code" });
    await user.tab();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    const back = await screen.findByRole(
      "button",
      { name: "Return to Library" },
      { timeout: 3000 }
    );
    expect(back).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(input).toHaveFocus();
    expect(input).toHaveValue("acme/private");
    expect(
      screen.queryByRole("button", { name: /sign in through Settings/i })
    ).toBeNull();
    expect(sandbox.github.branchRequests).toHaveLength(0);
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("heading", { name: "Choose Skills and AI tools" })
    ).toHaveFocus();
    expect(sandbox.github.branchRequests).toHaveLength(1);
    expect(await engine.listLibrarySkills()).toEqual([]);
  });

  it("hands focus back to the Source if approval arrives while the sign-in action is focused", async () => {
    sandbox.account.device.interval = 1;
    const approved = gate();
    const engine = sandbox.launchEngine();
    renderLoadout({
      ...engine,
      pollGitHubSignIn: () => approved.waiting.then(engine.pollGitHubSignIn),
    });
    const user = userEvent.setup();
    await findSkill(user, "acme/missing");
    await user.click(await findLookupSignIn());
    await screen.findByRole("button", { name: "Copy code" });
    await user.click(screen.getByRole("button", { name: "Library" }));
    const resume = await findLookupSignIn();
    resume.focus();
    expect(resume).toHaveFocus();
    approved.release();
    await waitFor(() => expect(resume).not.toBeInTheDocument(), {
      timeout: 3000,
    });
    const input = screen.getByRole("textbox", { name: "GitHub repository" });
    expect(input).toHaveFocus();
    expect(input).toHaveValue("acme/missing");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("GitHub in Settings", () => {
  it("keeps request limits in optional help and closes it when signing in", async () => {
    const { user, click } = await openSettings();
    const help = screen.getByText("GitHub request limits");
    await user.click(help);
    expect(screen.getByText(/60 to 5,000/)).toBeVisible();
    await click("Sign in with GitHub");
    await screen.findByText("WDJB-MJHT");
    expect(screen.queryByText(/60 to 5,000/)).toBeNull();
    expect(screen.getByText("github.com/login/device")).toBeVisible();
  });

  it("announces sign-in steps once and keeps the device code out of the live region", async () => {
    const engine = sandbox.launchEngine();
    const start = gate();
    const cancel = gate();
    renderLoadout({
      ...engine,
      startGitHubSignIn: () => start.waiting.then(engine.startGitHubSignIn),
      cancelGitHubSignIn: () => cancel.waiting.then(engine.cancelGitHubSignIn),
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const signIn = await screen.findByRole("button", {
      name: "Sign in with GitHub",
    });
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    await user.click(signIn);
    expect(screen.queryByRole("status")).toBeNull();
    expect(politeRegion()).toHaveTextContent("Requesting a one-time code…");
    start.release();
    await screen.findByText("WDJB-MJHT");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(politeRegion()).toHaveTextContent("Cancelling…");
    cancel.release();
    await screen.findByRole("button", { name: "Sign in with GitHub" });
    await expectToast("Sign-in cancelled.");
    expect(messages).toEqual([
      "Requesting a one-time code…",
      "Your GitHub one-time code is ready.",
      "Cancelling…",
    ]);
  });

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
    expect(await screen.findByText(/Signed in as @octocat/)).toBeVisible();
    vi.setSystemTime(Date.now() + 15897600000);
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
    await click("Add to Library");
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
  it.each([
    ["Copy code", "Code copied."],
    ["Open GitHub in browser", "Enter the code in your browser."],
  ])(
    "re-announces %s in one toast and clears it when sign-in ends",
    async (action, message) => {
      const { click } = await openSettings();
      await click("Sign in with GitHub");
      await screen.findByRole("button", { name: action });
      await waitForAnnouncer();
      const messages = observeAnnouncements();
      await click(action);
      const region = within(
        await screen.findByRole("region", { name: "Notifications" })
      );
      const status = region.getByRole("status");
      expect(status).toHaveTextContent(message);
      const announced = vi.fn<MutationCallback>();
      const observer = new MutationObserver(announced);
      observer.observe(status, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      await click(action);
      observer.disconnect();
      expect(announced).toHaveBeenCalled();
      expect(messages).toEqual([]);
      expect(region.getByRole("status")).toHaveTextContent(message);
      expect(screen.getByRole("button", { name: action })).toHaveFocus();
      expect(within(screen.getByRole("main")).queryByText(message)).toBeNull();
      await click("Cancel");
      expect(screen.queryByText(message)).toBeNull();
    }
  );

  it("defers a completed copy until the Target confirmation closes", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const { click, copyGitHubCode, user } = await openSettings();
    const delayed = gate();
    copyGitHubCode.mockReturnValueOnce(delayed.waiting);
    await click("Sign in with GitHub");
    await click("Copy code");
    await click("AI Tools");
    const toggle = await screen.findByRole("switch", {
      name: "Manage Skills for Cursor",
    });
    await user.click(toggle);
    const dialog = await screen.findByRole("alertdialog");
    delayed.release();
    await delayed.waiting;
    await user.tab();
    expect(dialog).toHaveAttribute("open");
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    await user.keyboard("{Escape}");
    await expectToast("Code copied.");
    expect(toggle).toHaveFocus();
  });

  it("replaces copy guidance on retry and ignores a late failure from an earlier click", async () => {
    const { click, copyGitHubCode } = await openSettings();
    await click("Sign in with GitHub");
    const delayed = gate();
    copyGitHubCode
      .mockImplementationOnce(async () => {
        await delayed.waiting;
        throw new Error("Unavailable");
      })
      .mockRejectedValueOnce(new Error("Unavailable"));
    await click("Copy code");
    await click("Copy code");
    const region = within(
      await screen.findByRole("region", { name: "Notifications" })
    );
    expect(region.getByRole("status")).toHaveTextContent(
      "Select the code to copy it manually."
    );
    await click("Copy code");
    delayed.release();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(region.getByRole("status")).toHaveTextContent("Code copied.");
  });

  it("stops waiting and clears the code on cancel", async () => {
    const { click } = await openSettings();
    await click("Sign in with GitHub");
    await click("Cancel");
    const notifications = await screen.findByRole("region", {
      name: "Notifications",
    });
    expect(
      await within(notifications).findByText(/sign-in cancelled/i)
    ).toBeVisible();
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
  it("clears an expired code and lets the user request another from the keyboard", async () => {
    sandbox.account.device.expires_in = 1;
    const { click, user } = await openSettings();
    await click("Sign in with GitHub");
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
    expect(
      await screen.findByRole("alert", {}, { timeout: 3000 })
    ).toHaveTextContent(/code expired/i);
    expect(screen.queryByText("WDJB-MJHT")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Get new code" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy code" })).toHaveFocus();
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
    await click("Add to Library");
    await user.type(
      screen.getByRole("textbox", { name: "GitHub repository" }),
      "acme/private"
    );
    await click("Find Skill");
    await reviewInstallation(user);
    await click("Add to Library");
    expect(
      await screen.findByRole("listitem", { name: "pdf-tools" })
    ).toBeVisible();
    await click("Settings");
    const messages = observeAnnouncements();
    await click("Sign out");
    expect(
      await screen.findByRole("button", { name: "Sign in with GitHub" })
    ).toBeEnabled();
    expect(await sandbox.account.secretStore.read()).toBeUndefined();
    expect(messages).toEqual(["Signing out…", "Signed out of GitHub."]);
  });
});
