import userEvent from "@testing-library/user-event";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/vue";
import { beforeEach, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import type { LoadoutBridge } from "../../../shared/loadout-bridge";
import { renderLoadout } from "../testing/render-loadout";
import { tab, waitForSwitch } from "../testing/loadout-queries";
import {
  observeAnnouncements,
  waitForAnnouncer,
} from "../testing/announcements";

const sandbox = useCoreSandbox();

// A Library with nothing in it opens on first-launch setup instead.
beforeEach(() => sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []));

it("saves independent Windows switches with the keyboard and keeps focus", async () => {
  const user = userEvent.setup();

  async function open() {
    renderLoadout({ ...sandbox.launchEngine(), platform: "win32" });
    await user.click(tab("Settings"));

    return within(await screen.findByRole("region", { name: "Windows" }));
  }

  const windows = await open();
  const names = [
    "Start Loadout with Windows",
    "Minimise to tray",
    "Close to tray",
  ];

  for (const name of names) {
    const control = await windows.findByRole("switch", { name });
    expect(control).not.toBeChecked();
    control.focus();
    await user.keyboard(" ");
    await waitFor(() => expect(control).toBeChecked());
    expect(control).toHaveFocus();
  }

  await user.click(windows.getByRole("switch", { name: names[1] }));
  await waitFor(() =>
    expect(windows.getByRole("switch", { name: names[1] })).not.toBeChecked()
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

      if (!writable) {
        throw new Error("Disk full.");
      }

      await engine.setWindowSettings(next);
    },
  });
  await user.click(tab("Settings"));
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
  await user.click(tab("Settings"));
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
  "omits Windows settings on %s",
  async (platform) => {
    renderLoadout({ ...sandbox.launchEngine(), platform });
    await userEvent.setup().click(tab("Settings"));
    await screen.findByRole("heading", { name: "Appearance" });
    expect(screen.queryByRole("region", { name: "Windows" })).toBeNull();
  }
);

async function openSettings() {
  const user = userEvent.setup();
  renderLoadout(sandbox.launchEngine());
  await user.click(tab("Settings"));

  return user;
}

it("offers System, Light and Dark in Settings and restores the last selection", async () => {
  const user = await openSettings();
  const appearance = within(screen.getByRole("region", { name: "Appearance" }));
  const theme = await appearance.findByRole("radiogroup", { name: "Theme" });
  expect(appearance.getByRole("group", { name: "Zoom" })).toBeVisible();

  async function select(name: string) {
    const option = await screen.findByRole("radio", { name });
    await waitFor(() => expect(option).not.toHaveAttribute("aria-disabled"));
    await user.click(option);
    expect(option).toBeChecked();
  }

  expect(within(theme).getByRole("radio", { name: "System" })).toBeChecked();
  await select("Light");
  await user.click(tab("Library"));
  expect(
    screen.queryByRole("radio", { name: "Light" })
  ).not.toBeInTheDocument();
  await user.click(tab("Settings"));
  expect(await screen.findByRole("radio", { name: "Light" })).toBeChecked();
  await select("Dark");
  await select("System");
  await waitFor(() =>
    expect(screen.getByRole("radio", { name: "Dark" })).not.toHaveAttribute(
      "aria-disabled"
    )
  );
});

it("announces the current zoom once and keeps focus when the window resizes", async () => {
  const user = userEvent.setup();
  let factor = 1;
  renderLoadout({
    ...sandbox.launchEngine(),
    getZoomFactor: () => factor,
  });
  await user.click(tab("Settings"));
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
  await user.click(tab("Settings"));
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
  await user.click(tab("Settings"));
  const dark = await screen.findByRole("radio", { name: "Dark" });
  await waitForAnnouncer();
  const messages = observeAnnouncements();
  await user.click(dark);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Disk full/);
  expect(messages).toEqual([]);
  expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Dark" })).not.toHaveAttribute(
    "aria-disabled"
  );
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
  await user.click(tab("Settings"));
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

  function unlessReachable<T>(read: () => Promise<T>) {
    return async () => {
      if (!reachable) {
        throw new Error("Disk busy.");
      }

      return read();
    };
  }

  renderLoadout({
    ...engine,
    platform: "win32",
    getWindowSettings: unlessReachable(engine.getWindowSettings),
    getAppearance: unlessReachable(engine.getAppearance),
    getUpdateSettings: unlessReachable(engine.getUpdateSettings),
  });
  await user.click(tab("Settings"));
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(3));
  reachable = true;
  await user.click(tab("Library"));
  await user.click(tab("Settings"));
  expect(await screen.findByRole("radio", { name: "System" })).toBeChecked();
  expect(
    await screen.findByRole("combobox", { name: "Check for new versions" })
  ).toHaveDisplayValue("Every day");
  expect(
    await screen.findByRole("switch", { name: "Close to tray" })
  ).not.toBeChecked();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("saves how often to check and what to do with new versions", async () => {
  const user = await openSettings();
  const frequency = await screen.findByRole("combobox", {
    name: "Check for new versions",
  });
  expect(frequency).toHaveDisplayValue("Every day");
  const answers = screen.getByRole("radiogroup", {
    name: "When there’s a new version",
  });
  const install = within(answers).getByRole("radio", { name: "Install it" });
  expect(
    within(answers).getByRole("radio", { name: "Let me choose" })
  ).toBeChecked();
  await waitForAnnouncer();
  const messages = observeAnnouncements();

  for (const label of ["Only when I ask", "Every 6 hours"]) {
    await user.selectOptions(frequency, label);
    await waitFor(() => expect(frequency).toHaveDisplayValue(label));
  }

  await user.click(install);
  await waitFor(() =>
    expect(messages).toEqual([
      "Saved. Checks for new versions: Only when I ask.",
      "Saved. Checks for new versions: Every 6 hours.",
      "Saved. Loadout installs new versions.",
    ])
  );
  expect(screen.queryByRole("status")).toBeNull();

  cleanup();
  await openSettings();
  expect(
    await screen.findByRole("combobox", { name: "Check for new versions" })
  ).toHaveDisplayValue("Every 6 hours");
  expect(screen.getByRole("radio", { name: "Install it" })).toBeChecked();
});

it("keeps update settings as saved while a change is pending or fails", async () => {
  const user = userEvent.setup();
  const engine = sandbox.launchEngine();
  const pending = gate();
  let writable = false;
  const save = vi.fn<typeof engine.setUpdateSettings>(async (next) => {
    await pending.waiting;

    if (!writable) {
      throw new Error("Disk full.");
    }

    return engine.setUpdateSettings(next);
  });
  renderLoadout({ ...engine, setUpdateSettings: save });
  await user.click(tab("Settings"));
  const frequency = await screen.findByRole("combobox", {
    name: "Check for new versions",
  });
  const install = screen.getByRole("radio", { name: "Install it" });
  await waitForAnnouncer();
  const messages = observeAnnouncements();
  await user.selectOptions(frequency, "Only when I ask");
  expect(frequency).toHaveAttribute("aria-disabled", "true");
  expect(frequency).toHaveFocus();
  expect(frequency).toHaveDisplayValue("Every day");
  await user.selectOptions(frequency, "Every 6 hours");
  await user.click(install);
  // It keeps the keyboard, and stays as it was.
  expect(install).toBeEnabled();
  expect(install).toHaveFocus();
  expect(install).toHaveAttribute("aria-disabled", "true");
  expect(install).not.toBeChecked();
  expect(save).toHaveBeenCalledTimes(1);
  pending.release();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn't save update settings: Disk full."
  );
  expect(frequency).toHaveDisplayValue("Every day");
  expect(screen.getByRole("radio", { name: "Let me choose" })).toBeChecked();
  expect(messages).toEqual([]);

  writable = true;
  await user.click(install);
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(install).toBeChecked();
  expect(install).toHaveFocus();
  await waitFor(() =>
    expect(messages).toEqual(["Saved. Loadout installs new versions."])
  );
});
