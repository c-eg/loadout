import { EventEmitter } from "node:events";
import {
  app,
  type BrowserWindow,
  type MenuItemConstructorOptions,
} from "electron";
import { afterEach, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../core/testing/core-sandbox";
import { gate } from "../core/testing/gate";
import { navigate } from "../shared/loadout-bridge";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../core/testing/skill-fixtures";
import { readWindowSettings, registerWindowsTray } from "./windows-tray";

const sandbox = useCoreSandbox();
const icons = new Set<TestTray>();

function currentIcon() {
  return [...icons][0];
}

function selectTrayItem(label: string) {
  const item = currentIcon()!.menu.find((entry) => entry.label === label);
  (item!.click as () => void)();
}

let broken = false;
class TestTray extends EventEmitter {
  menu: MenuItemConstructorOptions[] = [];

  constructor() {
    super();

    if (broken) {
      throw new Error("Unavailable");
    }

    icons.add(this);
  }

  setToolTip() {}

  setContextMenu(menu: MenuItemConstructorOptions[]) {
    this.menu = menu;
  }

  destroy() {
    icons.delete(this);
  }
}

vi.mock("electron", () => ({
  app: Object.assign(new EventEmitter(), {
    isPackaged: true,
    getLoginItemSettings: vi.fn<
      () => Pick<Electron.LoginItemSettings, "launchItems">
    >(() => ({
      launchItems: [
        {
          name: "Loadout",
          scope: "user",
          enabled: true,
          path: process.execPath,
          args: [],
        },
      ],
    })),
    setLoginItemSettings: vi.fn<typeof app.setLoginItemSettings>(),
    quit: vi.fn<typeof app.quit>(),
  }),
  Menu: { buildFromTemplate: (items: unknown) => items },
  get Tray() {
    return TestTray;
  },
}));

afterEach(() => {
  app.removeAllListeners();
  icons.clear();
  broken = false;
  vi.resetAllMocks();
});

function desktop() {
  let state = "hidden";
  const window = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), {
      isDestroyed: () => state === "closed",
      isLoadingMainFrame: (): boolean => false,
      send: vi.fn<(channel: string, value: unknown) => void>(),
    }),
    isMinimized: () => state === "minimised",
    isVisible: () => state !== "hidden",
    hide: () => {
      state = "hidden";
    },
    minimize() {
      state = "minimised";
      window.emit("minimize");
    },
    show: () => {
      state = "open";
    },
    restore: () => {
      state = "open";
    },
    focus: () => {
      state = "focused";
    },
    close() {
      const event = { preventDefault: vi.fn<() => void>() };
      window.emit("close", event);

      if (!event.preventDefault.mock.calls.length) {
        state = "closed";
      }
    },
  });
  const engine = sandbox.launchEngine();
  const check = vi.fn<() => void>();

  async function launch(signIn = false) {
    const tray = registerWindowsTray({
      window: window as unknown as BrowserWindow,
      engine,
      initialSettings: await readWindowSettings(engine, signIn),
      icon: "icon.png",
      check,
    });
    tray.open(signIn);

    return tray;
  }

  return { window, engine, launch, check, state: () => state };
}

it.each([0, 1, 2, 3, 4, 5, 6, 7])(
  "honours independent sign-in, minimise and close choices (%i)",
  async (bits) => {
    const { window, engine, launch, state } = desktop();
    const startWithWindows = !!(bits & 1);
    const minimiseToTray = !!(bits & 2);
    const closeToTray = !!(bits & 4);
    await engine.setWindowSettings({
      startWithWindows,
      minimiseToTray,
      closeToTray,
    });
    const tray = await launch(startWithWindows);
    expect(icons.size).toBe(bits ? 1 : 0);
    expect(state()).toBe(startWithWindows ? "hidden" : "open");
    currentIcon()?.emit("double-click");
    expect(state()).toBe(bits ? "focused" : "open");
    window.minimize();
    expect(state()).toBe(minimiseToTray ? "hidden" : "minimised");
    tray.restore();
    expect(state()).toBe("focused");
    window.close();
    expect(state()).toBe(closeToTray ? "hidden" : "closed");
  }
);

it("opens the last tray choice once the sign-in window has loaded", async () => {
  const { engine, launch, window, state } = desktop();
  await engine.setWindowSettings({
    startWithWindows: true,
    minimiseToTray: false,
    closeToTray: false,
  });
  const { webContents } = window;
  webContents.isLoadingMainFrame = () => true;
  await launch(true);
  selectTrayItem("Updates");
  selectTrayItem("Settings");
  expect(webContents.send).not.toHaveBeenCalled();
  webContents.isLoadingMainFrame = () => false;
  webContents.emit("did-finish-load");
  expect(state()).toBe("focused");
  expect(webContents.send).toHaveBeenCalledExactlyOnceWith(
    navigate,
    "settings"
  );
});

it("ignores a notification clicked after the window has closed", async () => {
  const { launch, window, state } = desktop();
  const { webContents } = window;
  const tray = await launch();
  window.close();
  // Electron rejects property access on a destroyed BrowserWindow.
  Object.defineProperty(window, "webContents", {
    get() {
      throw new TypeError("Object has been destroyed");
    },
  });
  tray.openScreen("updates");
  expect(state()).toBe("closed");
  expect(webContents.send).not.toHaveBeenCalled();
});

it("requires a new opt-in after uninstall removes the login item", async () => {
  const { engine, launch } = desktop();
  const saved = {
    startWithWindows: true,
    minimiseToTray: false,
    closeToTray: false,
  };
  await engine.setWindowSettings(saved);
  vi.mocked(app.getLoginItemSettings, { partial: true }).mockReturnValue({
    launchItems: [],
  });
  const tray = await launch();
  expect(icons.size).toBe(0);
  expect(await tray.getWindowSettings()).toEqual({
    ...saved,
    startWithWindows: false,
  });
  expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  await tray.setWindowSettings(saved);
  expect(icons.size).toBe(1);
  expect(app.setLoginItemSettings).toHaveBeenCalledWith(
    expect.objectContaining({ openAtLogin: true })
  );
});

it.each(["disabled", "unreadable"])(
  "leaves a %s login item alone on launch",
  async (status) => {
    const { engine, launch } = desktop();
    const saved = {
      startWithWindows: true,
      minimiseToTray: true,
      closeToTray: false,
    };
    await engine.setWindowSettings(saved);
    const getLogin = vi.mocked(app.getLoginItemSettings, { partial: true });

    if (status === "disabled") {
      getLogin.mockReturnValue({
        launchItems: [
          {
            name: "Loadout",
            scope: "user",
            enabled: false,
            path: process.execPath,
            args: [],
          },
        ],
      });
    } else {
      getLogin.mockImplementation(() => {
        throw new Error("Access denied");
      });
    }

    const tray = await launch();
    expect(await tray.getWindowSettings()).toEqual(saved);
    await tray.setWindowSettings({ ...saved, minimiseToTray: false });
    expect(icons.size).toBe(1);
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  }
);

it("keeps a single tray until the last switch goes off and registers only an explicit startup choice", async () => {
  const { launch, state, check } = desktop();
  const tray = await launch();
  const settings = {
    startWithWindows: true,
    minimiseToTray: false,
    closeToTray: false,
  };
  expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  await tray.setWindowSettings(settings);
  expect(app.setLoginItemSettings).toHaveBeenCalledWith(
    expect.objectContaining({ openAtLogin: true, args: ["--loadout-sign-in"] })
  );
  await tray.setWindowSettings({ ...settings, closeToTray: true });
  expect(currentIcon()?.menu.map((item) => item.label ?? item.type)).toEqual([
    "Library",
    "Updates",
    "Settings",
    "separator",
    "Check for Skill Updates",
    "separator",
    "Exit Loadout",
  ]);
  selectTrayItem("Check for Skill Updates");
  expect(check).toHaveBeenCalledOnce();
  expect(state()).toBe("open");
  await tray.setWindowSettings({
    ...settings,
    startWithWindows: false,
    closeToTray: true,
  });
  expect(app.setLoginItemSettings).toHaveBeenLastCalledWith(
    expect.objectContaining({ openAtLogin: false })
  );
  expect(icons.size).toBe(1);
  await tray.setWindowSettings({ ...settings, startWithWindows: false });
  expect(icons.size).toBe(0);
  await tray.setWindowSettings({ ...settings, closeToTray: true });
  selectTrayItem("Exit Loadout");
  expect(app.quit).toHaveBeenCalledOnce();
});

it("Exit waits for an automatic update, bypasses Close to tray and keeps startup enabled", async () => {
  await sandbox.enableTargets("cursor");
  await sandbox.installSkill("acme/tools", pdfToolsFiles, ["cursor"]);
  sandbox.github.publish("acme/tools", { files: revisedPdfToolsFiles });
  await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
  sandbox.github.publish("acme/slides", {
    files: { ...slidesFiles, guide: "more" },
  });
  const started = gate();
  const download = gate();
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (url.startsWith("https://raw.githubusercontent.com/")) {
      started.release();
      await download.waiting;
    }

    return request(url, init);
  };
  const { launch, engine, window, state } = desktop();
  await engine.setUpdateSettings({
    frequency: "daily",
    autoApplyUpdates: true,
  });
  const settings = {
    startWithWindows: true,
    minimiseToTray: false,
    closeToTray: true,
  };
  await engine.setWindowSettings(settings);
  await launch();
  vi.mocked(app.quit).mockImplementation(() => {
    const event = { preventDefault: vi.fn<() => void>() };
    app.emit("before-quit", event);

    if (!event.preventDefault.mock.calls.length) {
      window.close();
    }
  });
  const result = engine.checkForUpdatesIfDue();
  await started.waiting;
  selectTrayItem("Exit Loadout");
  const before = state();
  download.release();
  await result;
  expect(before).not.toBe("closed");
  await vi.waitFor(() => expect(state()).toBe("closed"));
  const reopened = sandbox.launchEngine();
  expect(await reopened.getWindowSettings()).toEqual(settings);
  expect(await reopened.listLibrarySkills()).toMatchObject([
    {
      description: "Updated instructions.",
      activeTargets: [{ copy: "synced" }],
    },
    { name: "slides" },
  ]);
  expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
    kind: "completed",
    applied: 1,
  });
});

it("falls back to the taskbar for the session after tray setup fails", async () => {
  const { launch, engine, window, state } = desktop();
  const settings = {
    startWithWindows: true,
    minimiseToTray: true,
    closeToTray: true,
  };
  await engine.setWindowSettings(settings);
  broken = true;
  const tray = await launch(true);
  expect(state()).toBe("minimised");
  broken = false;
  tray.restore();
  await tray.setWindowSettings({ ...settings, minimiseToTray: false });
  expect(icons.size).toBe(0);
  window.close();
  expect(state()).toBe("closed");
  expect(await engine.getWindowSettings()).toEqual({
    ...settings,
    minimiseToTray: false,
  });
});
