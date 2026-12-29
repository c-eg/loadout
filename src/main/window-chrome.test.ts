import { EventEmitter } from "node:events";
import {
  nativeTheme,
  type BaseWindow,
  type BrowserWindow,
  type BrowserWindowConstructorOptions,
  type KeyboardEvent,
  type MenuItemConstructorOptions,
  type Point,
  type TitleBarOverlay,
} from "electron";
import { describe, expect, it, vi } from "vitest";
import type { DesktopPlatform } from "../shared/window-chrome";
import { applicationMenuTemplate, createLoadoutWindow } from "./window-chrome";

vi.mock("electron", () => ({
  nativeTheme: Object.assign(new EventEmitter(), {
    themeSource: "system",
    shouldUseDarkColors: true,
  }),
  // Records what Electron would draw. Zoom follows Chromium's 1.2 ^ level.
  BrowserWindow: class extends EventEmitter {
    readonly options: BrowserWindowConstructorOptions;
    private background: BrowserWindowConstructorOptions["backgroundColor"];
    private overlay: BrowserWindowConstructorOptions["titleBarOverlay"];
    private buttonPosition: Point | undefined;
    private menuBarVisible = true;
    readonly webContents = Object.assign(new EventEmitter(), {
      zoomLevel: 0,
      insertedCss: new Map<string, string>(),
      getZoomFactor() {
        return 1.2 ** this.zoomLevel;
      },
      async insertCSS(css: string) {
        const key = `css-${this.insertedCss.size}-${Math.random()}`;
        this.insertedCss.set(key, css);

        return key;
      },
      async removeInsertedCSS(key: string) {
        this.insertedCss.delete(key);
      },
    });

    constructor(options: BrowserWindowConstructorOptions) {
      super();
      this.options = options;
      this.background = options.backgroundColor;
      this.overlay = options.titleBarOverlay;
      this.buttonPosition = options.trafficLightPosition;
    }

    getBackgroundColor() {
      return this.background;
    }

    setBackgroundColor(color: string) {
      this.background = color;
    }

    setTitleBarOverlay(options: TitleBarOverlay) {
      this.overlay = { ...(this.overlay as TitleBarOverlay), ...options };
    }

    titleBarOverlay() {
      return this.overlay;
    }

    getWindowButtonPosition() {
      return this.buttonPosition;
    }

    setWindowButtonPosition(position: Point) {
      this.buttonPosition = position;
    }

    setMenuBarVisibility(visible: boolean) {
      this.menuBarVisible = visible;
    }

    isMenuBarVisible() {
      return this.menuBarVisible;
    }
  },
}));

type RecordingWindow = BrowserWindow & {
  options: BrowserWindowConstructorOptions;
  titleBarOverlay(): TitleBarOverlay | undefined;
  webContents: { insertedCss: Map<string, string> };
};

function openWindow(platform: DesktopPlatform) {
  return createLoadoutWindow({}, platform) as RecordingWindow;
}

function setSystemDark(dark: boolean) {
  Object.assign(nativeTheme, { shouldUseDarkColors: dark });
  nativeTheme.emit("updated");
}

function menuItems(template: MenuItemConstructorOptions[]) {
  return template.flatMap((item): MenuItemConstructorOptions[] => [
    item,
    ...(Array.isArray(item.submenu) ? menuItems(item.submenu) : []),
  ]);
}

function roles(template: MenuItemConstructorOptions[]) {
  return menuItems(template).flatMap((item) => item.role ?? []);
}

function chooseMenuItem(
  template: MenuItemConstructorOptions[],
  label: string,
  window: BrowserWindow
) {
  const item = menuItems(template).find(
    (candidate) => candidate.label === label
  );

  if (!item?.click) {
    throw new Error(`The menu has no ${label} item.`);
  }

  item.click(
    item as never,
    window as unknown as BaseWindow,
    {} as KeyboardEvent
  );
}

describe("Loadout window chrome", () => {
  it("opens dark on a dark system, follows OS changes and stops after close", () => {
    setSystemDark(true);
    const window = openWindow("win32");
    expect(window.getBackgroundColor()).toBe("#17171b");
    setSystemDark(false);
    expect(window.getBackgroundColor()).toBe("#f7f7f8");
    window.emit("closed");
    setSystemDark(true);
    expect(window.getBackgroundColor()).toBe("#f7f7f8");
  });

  it.each(["win32", "linux"] as const)(
    "replaces the %s title bar and menu bar with standard-height transparent controls that follow the theme",
    (platform) => {
      setSystemDark(true);
      const window = openWindow(platform);
      expect(window.options.titleBarStyle).toBe("hidden");
      expect(window.titleBarOverlay()).toEqual({
        color: "#01000000",
        symbolColor: "#ececf1",
        height: 32,
      });
      expect(window.isMenuBarVisible()).toBe(false);
      setSystemDark(false);
      expect(window.titleBarOverlay()).toEqual({
        color: "#01000000",
        symbolColor: "#1c1c21",
        height: 32,
      });
    }
  );

  it("tucks the macOS traffic lights into the middle of the top bar", () => {
    const window = openWindow("darwin");
    expect(window.options.titleBarStyle).toBe("hiddenInset");
    expect(window.titleBarOverlay()).toBeUndefined();
    expect(window.getWindowButtonPosition()).toEqual({ x: 16, y: 14 });
    setSystemDark(false);
    expect(window.titleBarOverlay()).toBeUndefined();
  });

  it.each([
    {
      platform: "win32",
      controls: (window: RecordingWindow) => window.titleBarOverlay()?.height,
      // Standard 32px caption buttons, however far the page zooms.
      sizes: [32, 32, 32, 32, 32, 32, 32],
    },
    {
      platform: "darwin",
      controls: (window: RecordingWindow) =>
        window.getWindowButtonPosition()?.y,
      // Centred until the top bar reaches its 32px minimum.
      sizes: [16, 14, 12, 10, 9, 8, 14],
    },
  ] as const)(
    "keeps the $platform window controls aligned with the top bar as the page zooms",
    ({ platform, controls, sizes }) => {
      const window = openWindow(platform);
      const menu = applicationMenuTemplate(platform);
      const labels = ["Zoom In", ...Array(5).fill("Zoom Out"), "Actual Size"];
      const seen = labels.map((label) => {
        chooseMenuItem(menu, label, window);

        return controls(window);
      });
      expect(seen).toEqual(sizes);
      expect(window.webContents.zoomLevel).toBe(0);
    }
  );

  it.each([
    {
      platform: "darwin",
      // Clear of the traffic lights, which page zoom doesn't resize.
      atLoad:
        ":root { --top-bar-min-height: 32px; --traffic-lights-end: 70px; }",
      zoomedOut:
        ":root { --top-bar-min-height: 39px; --traffic-lights-end: 84px; }",
    },
    {
      platform: "win32",
      atLoad: ":root { --top-bar-min-height: 32px; }",
      zoomedOut: ":root { --top-bar-min-height: 39px; }",
    },
  ] as const)(
    "tells the $platform top bar how much room the window controls need as the page zooms",
    async ({ platform, atLoad, zoomedOut }) => {
      const window = openWindow(platform);
      const insertedCss = () => [...window.webContents.insertedCss.values()];
      window.webContents.emit("did-finish-load");
      await vi.waitFor(() => expect(insertedCss()).toEqual([atLoad]));
      const menu = applicationMenuTemplate(platform);
      chooseMenuItem(menu, "Zoom Out", window);
      chooseMenuItem(menu, "Zoom Out", window);
      await vi.waitFor(() => expect(insertedCss()).toEqual([zoomedOut]));
    }
  );

  it("realigns the window controls with a zoom level the page keeps after loading", async () => {
    const window = openWindow("darwin");
    window.webContents.zoomLevel = -2;
    window.webContents.emit("did-finish-load");
    expect(window.getWindowButtonPosition()).toEqual({ x: 16, y: 8 });
    await vi.waitFor(() =>
      expect([...window.webContents.insertedCss.values()]).toEqual([
        ":root { --top-bar-min-height: 47px; --traffic-lights-end: 101px; }",
      ])
    );
  });
});

describe("application menu", () => {
  it.each(["win32", "linux"] as const)(
    "keeps edit and zoom shortcuts on %s without a visible File, Window or Help menu",
    (platform) => {
      const template = applicationMenuTemplate(platform);
      expect(template.map((menu) => menu.role ?? menu.label)).toEqual([
        "editMenu",
        "View",
      ]);
      expect(
        menuItems(template).flatMap((item) => item.accelerator ?? [])
      ).toEqual(
        expect.arrayContaining([
          "CommandOrControl+0",
          "CommandOrControl+Plus",
          "CommandOrControl+-",
        ])
      );
    }
  );

  it("keeps the standard macOS application, Edit, View and Window menus", () => {
    const template = applicationMenuTemplate("darwin");
    expect(template.map((menu) => menu.role ?? menu.label)).toEqual([
      "appMenu",
      "editMenu",
      "View",
      "windowMenu",
    ]);
    expect(roles(template)).toContain("togglefullscreen");
  });

  it("offers reload and developer tools only to unpackaged builds", () => {
    expect(roles(applicationMenuTemplate("win32"))).not.toContain(
      "toggleDevTools"
    );
    expect(
      roles(applicationMenuTemplate("win32", { developerTools: true }))
    ).toEqual(expect.arrayContaining(["reload", "toggleDevTools"]));
  });
});
