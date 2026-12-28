import { expect, test, type ElectronApplication } from "@playwright/test";
import { expectBrand, expectNativeControls } from "./electron";
import {
  capturePagePng,
  installSkill,
  openLibrary,
  openSettings,
  setAppearance,
  setTargetEnabled,
  showScreen,
  waitForFontsAndFrame,
} from "./loadout-ui";
import { useElectronFixture, setPageZoom } from "./electron-fixture";

const fixture = useElectronFixture();
const {
  isolatedEnvironment,
  launchLoadout,
  launchNarrowWindowWithSkillSource,
} = fixture;

test("@smoke shows the Loadout brand and adapts the primary action to the system theme", async () => {
  const app = await launchLoadout();
  const window = await app.firstWindow();
  await openLibrary(window);
  await expectBrand(app, window);

  const add = window.getByRole("button", { name: "Add Skills" });
  await window.emulateMedia({ colorScheme: "light" });
  await expect(add).toHaveCSS("background-color", "rgb(37, 99, 235)");
  await expect(add).toHaveCSS("color", "rgb(255, 255, 255)");
  await window.emulateMedia({ colorScheme: "dark" });
  await expect(add).toHaveCSS("background-color", "rgb(96, 165, 250)");
  await expect(add).toHaveCSS("color", "rgb(12, 18, 34)");
  await add.hover();
  await expect(add).toHaveCSS("background-color", "rgb(125, 183, 255)");
});

test("@smoke pins Loadout's own top bar above scrolling content in place of the system title bar and menu bar", async () => {
  await fixture.sandbox.installClaudeCode();
  const app = await launchLoadout(
    { ...isolatedEnvironment(), LOADOUT_WINDOW_HEIGHT: "480" },
    ["--force-device-scale-factor=1"]
  );
  const window = await app.firstWindow();
  const topBar = window.getByRole("banner");
  const tabs = window.getByRole("navigation", { name: "Main" });
  const content = window.getByRole("main");
  await openLibrary(window);
  await expect(topBar).toHaveCSS("height", "44px");
  // The empty bar drags the window; the brand and tabs stay clickable.
  await expect(topBar).toHaveCSS("-webkit-app-region", "drag");
  for (const control of [
    topBar.getByRole("button", { name: "Loadout" }),
    tabs.getByRole("button", { name: "Library" }),
  ]) {
    await expect(control).toHaveCSS("-webkit-app-region", "no-drag");
  }
  await expectNativeControls(app, window);

  const source = window.getByRole("textbox", { name: "GitHub repository" });
  await window.getByRole("button", { name: "Add Skills" }).click();
  await expect(window).toHaveTitle("Add Skills — Loadout");
  await source.fill("acme/pdf-tools");
  await source.press("ControlOrMeta+A");
  await source.pressSequentially("x");
  await expect(source).toHaveValue("x");
  await source.press("ControlOrMeta+Z");
  await expect(source).toHaveValue("acme/pdf-tools");

  await openSettings(window);
  await waitForFontsAndFrame(window);
  const scrolled = await content.evaluate((region) => {
    region.scrollTo(0, region.scrollHeight);
    return region.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
  expect(await topBar.boundingBox()).toMatchObject({ y: 0, height: 44 });
  expect(await content.boundingBox()).toMatchObject({ y: 44, height: 436 });
  // The unfinished Add Skills page is still open in the Library.
  await showScreen(window, "Library");
  await expect(source).toHaveValue("acme/pdf-tools");
  await showScreen(window, "Settings");
  expect(await content.evaluate((region) => region.scrollTop)).toBe(scrolled);
});

function expectPngSize(png: Buffer, width: number, height: number) {
  // PNG dimensions start at bytes 16 and 20. DOM sizes round to whole CSS pixels.
  expect(Math.abs(png.readUInt32BE(16) - width)).toBeLessThanOrEqual(1);
  expect(Math.abs(png.readUInt32BE(20) - height)).toBeLessThanOrEqual(1);
}

test("captures the viewport and full scrolling page at different zoom levels", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await openSettings(window);
  const content = window.getByRole("main");
  for (const zoom of [1, 1.5]) {
    await setPageZoom(app, window, zoom);
    await expect.poll(() => window.evaluate(() => devicePixelRatio)).toBe(zoom);
    await waitForFontsAndFrame(window);
    const size = await content.evaluate((region) => ({
      viewportWidth: innerWidth * devicePixelRatio,
      viewportHeight: innerHeight * devicePixelRatio,
      width: region.scrollWidth * devicePixelRatio,
      height:
        (region.getBoundingClientRect().top + region.scrollHeight) *
        devicePixelRatio,
    }));
    const viewport = await capturePagePng(window, { fullPage: false });
    expectPngSize(viewport, size.viewportWidth, size.viewportHeight);
    expectPngSize(await capturePagePng(window), size.width, size.height);
  }
});

test("reveals a non-draggable skip link on the first Tab, even at maximum zoom", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  const skip = window.getByRole("link", { name: "Skip to main content" });
  const heading = window.getByRole("heading", {
    name: "Which AI tools should Loadout manage?",
  });
  for (const zoom of [1, 5]) {
    if (zoom !== 1) {
      await setPageZoom(app, window, zoom);
      await window.reload();
      await expect
        .poll(() => window.evaluate(() => devicePixelRatio))
        .toBe(zoom);
    }
    await heading.waitFor();
    await expect(skip).not.toBeInViewport();
    await window.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport({ ratio: 1 });
    await expect(skip).toHaveCSS("-webkit-app-region", "no-drag");
    await skip.click({ trial: true });
    await window.keyboard.press("Enter");
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
    expect(
      await heading.evaluate((el) => {
        const style = getComputedStyle(el);
        return (
          el.getBoundingClientRect().bottom +
            parseFloat(style.outlineOffset) +
            parseFloat(style.outlineWidth) <=
          innerHeight
        );
      })
    ).toBe(true);
    await expect(skip).not.toBeInViewport();
  }
});

test("Settings tracks both = and + zoom shortcuts on a US keyboard", async () => {
  const app = await launchLoadout();
  const window = await app.firstWindow();
  await window
    .getByRole("heading", { name: "Which AI tools should Loadout manage?" })
    .waitFor();
  const native = await app.browserWindow(window);
  // Playwright's page.keyboard bypasses Electron's input and menu handling.
  // Send the US equals key through WebContents, with and without Shift.
  for (const shift of [false, true]) {
    await native.evaluate((win, shifted) => {
      const modifier = process.platform === "darwin" ? "meta" : "control";
      for (const type of ["keyDown", "keyUp"] as const) {
        win.webContents.sendInputEvent({
          type,
          keyCode: "=",
          modifiers: shifted ? [modifier, "shift"] : [modifier],
        });
      }
    }, shift);
    await expect
      .poll(() => native.evaluate((win) => win.webContents.zoomLevel))
      .toBeCloseTo(shift ? 1 : 0.5);
    if (!shift) await openSettings(window);
    await expect(
      window.getByText(shift ? "120%" : "110%", { exact: true })
    ).toBeVisible();
  }
});

test("Settings changes the window zoom in shortcut steps and resets to actual size", async () => {
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await openSettings(page);
  const native = await app.browserWindow(page);
  const zoom = page.getByRole("group", { name: "Zoom" });
  await expect(zoom).toContainText("100%");
  for (const [name, level, percentage] of [
    ["Zoom out", -0.5, "91%"],
    ["Zoom in", 0, "100%"],
    ["Zoom in", 0.5, "110%"],
    ["Reset zoom", 0, "100%"],
  ] as const) {
    const button = zoom.getByRole("button", { name });
    await button.press("Enter");
    await expect(zoom).toContainText(percentage);
    await expect(button).toBeFocused();
    expect(
      await native.evaluate((win) => win.webContents.zoomLevel)
    ).toBeCloseTo(level);
  }
});

test("Ctrl and the mouse wheel zoom the page in shortcut steps", async () => {
  // Chromium leaves Control and the wheel to the system on macOS.
  test.skip(process.platform === "darwin");
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await openSettings(page);
  const native = await app.browserWindow(page);
  const zoom = page.getByRole("group", { name: "Zoom" });
  const turnWheel = (ticks: number, modifiers: "control"[]) =>
    native.evaluate(
      (win, [wheelTicksY, held]) =>
        win.webContents.sendInputEvent({
          type: "mouseWheel",
          x: 200,
          y: 200,
          deltaY: wheelTicksY * 120,
          wheelTicksY,
          canScroll: true,
          modifiers: held,
        }),
      [ticks, modifiers] as const
    );
  for (const [ticks, percentage] of [
    [1, "110%"],
    [1, "120%"],
    [-1, "110%"],
    [-1, "100%"],
    [-1, "91%"],
  ] as const) {
    await turnWheel(ticks, ["control"]);
    await expect(zoom).toContainText(percentage);
  }
  // Without Ctrl the wheel only scrolls.
  const scrollTop = () =>
    page.getByRole("main").evaluate((region) => region.scrollTop);
  const before = await scrollTop();
  await turnWheel(-1, []);
  await expect.poll(scrollTop).toBeGreaterThan(before);
  await expect(zoom).toContainText("91%");
});

test("keeps zoom controls in view and marks the limits in a narrow window", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await openSettings(page);
  const zoom = page.getByRole("group", { name: "Zoom" });
  for (const [action, steps, limit] of [
    ["Zoom in", 18, "500%"],
    ["Zoom out", 16, "25%"],
  ] as const) {
    const button = zoom.getByRole("button", { name: action });
    await button.focus();
    for (let step = 0; step < steps; step++) {
      await page.keyboard.press("Enter");
      await waitForFontsAndFrame(page);
      await expect(button).toBeInViewport({ ratio: 1 });
      if (action === "Zoom out" && step === steps - 2) {
        await expect(zoom).toContainText("25.5%");
      }
    }
    await expect(zoom).toContainText(limit);
    await expect(button).toBeFocused();
    await expect(button).toBeDisabled();
    expect(
      await zoom.evaluate((row) => row.scrollWidth - row.clientWidth)
    ).toBeLessThanOrEqual(1);
    await zoom.getByRole("button", { name: "Reset zoom" }).press("Enter");
    await expect(zoom).toContainText("100%");
  }
});

test("@smoke restores the selected zoom when Loadout reopens", async () => {
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await openSettings(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.getByRole("group", { name: "Zoom" })).toContainText("110%");
  await app.close();

  const restarted = await (await launchLoadout()).firstWindow();
  await openSettings(restarted);
  await expect(restarted.getByRole("group", { name: "Zoom" })).toContainText(
    "110%"
  );
});

test("swaps the tabs for a menu that stays usable up to the highest zoom", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  const nav = window.getByRole("navigation", { name: "Main" });
  const settingsTab = nav.getByRole("button", { name: "Settings" });
  const menuButton = nav.getByRole("button", { name: "Menu" });
  const menu = nav.getByRole("list", { name: "Screens" });
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await openLibrary(window);
  await expect(settingsTab).toBeVisible();
  await expect(menuButton).toBeHidden();

  // Zoom In from the View menu, as its shortcut would, up to Chromium's 500%.
  const zoomIn = (times: number) =>
    app.evaluate(({ BrowserWindow, Menu }, clicks) => {
      const zoomInItem = Menu.getApplicationMenu()
        ?.items.flatMap((item) => item.submenu?.items ?? [])
        .find((item) => item.label === "Zoom In");
      const mainWindow = BrowserWindow.getAllWindows()[0]!;
      for (let click = 0; click < clicks; click++) {
        zoomInItem!.click(undefined, mainWindow, mainWindow.webContents);
      }
      return Math.round(mainWindow.webContents.getZoomFactor() * 100);
    }, times);
  // Each click zooms half a level: 158%, which is narrow enough even beside
  // macOS's traffic lights, then 249%, then the 500% limit.
  for (const [times, screenName, title, zoomPercent] of [
    [5, "Settings", "Settings", 158],
    [5, "Library", "All Skills", 249],
    [8, "Settings", "Settings", 500],
  ] as const) {
    expect(await zoomIn(times)).toBe(zoomPercent);
    await expect(menuButton).toBeVisible();
    await expect(settingsTab).toBeHidden();
    if (zoomPercent === 500) {
      // At 500% the brand gives way to the menu, including its gap.
      await expect(
        window.getByRole("button", { name: "Loadout", exact: true })
      ).toBeHidden();
      await expect(nav).toHaveCSS("margin-left", "0px");
    }
    const room = await nav.evaluate(() => {
      // Chromium's Window Controls Overlay API is missing from TypeScript's DOM.
      const { windowControlsOverlay: overlay } = navigator as Navigator & {
        windowControlsOverlay?: {
          visible: boolean;
          getTitlebarAreaRect(): { right: number };
        };
      };
      return {
        controlsStart: overlay?.visible
          ? overlay.getTitlebarAreaRect().right
          : innerWidth,
        width: innerWidth,
        height: innerHeight,
      };
    });
    const button = (await menuButton.boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual(room.controlsStart);
    await menuButton.click();
    const list = (await menu.boundingBox())!;
    // Every choice, attention dot included, fits inside its own row.
    expect(
      await menu.evaluate((screens) =>
        Math.max(
          screens.scrollWidth - screens.clientWidth,
          ...[...screens.querySelectorAll("button")].map(
            (choice) => choice.scrollWidth - choice.clientWidth
          )
        )
      )
    ).toBe(0);
    expect(list.x).toBeGreaterThanOrEqual(0);
    expect(list.x + list.width).toBeLessThanOrEqual(room.width);
    expect(list.y + list.height).toBeLessThanOrEqual(room.height);
    // At the highest zoom the menu scrolls to fit below the top bar.
    await menu.getByRole("button", { name: screenName }).click();
    await expect(
      window.getByRole("heading", { name: title, exact: true })
    ).toBeFocused();
    await expect(window).toHaveTitle(`${screenName} — Loadout`);
    await expect(menu).toBeHidden();
  }
});

test("keeps native and rendered backgrounds in sync across Appearance changes and relaunch", async () => {
  const app = await launchLoadout();
  const window = await app.firstWindow();
  const systemDark = await app.evaluate(
    ({ nativeTheme }) => nativeTheme.shouldUseDarkColors
  );

  async function expectTheme(
    instance: ElectronApplication,
    source: "system" | "light" | "dark"
  ) {
    const dark = source === "system" ? systemDark : source === "dark";
    const page = await instance.firstWindow();
    const native = await instance.browserWindow(page);
    await expect
      .poll(() =>
        instance.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
      )
      .toBe(source);
    await expect
      .poll(() =>
        native.evaluate((win) => win.getBackgroundColor().toLowerCase())
      )
      .toBe(dark ? "#17171b" : "#f7f7f8");
    await expect(page.locator("html")).toHaveCSS(
      "background-color",
      dark ? "rgb(23, 23, 27)" : "rgb(247, 247, 248)"
    );
  }

  await expectTheme(app, "system");
  await openSettings(window);
  await expect(window.getByRole("radio", { name: "System" })).toBeChecked();
  // Restart with the opposite preference so falling back to the OS is visible.
  const override = systemDark ? "light" : "dark";
  for (const source of [systemDark ? "dark" : "light", override] as const) {
    await setAppearance(window, source);
    await expectTheme(app, source);
  }
  await app.close();

  const restarted = await launchLoadout();
  await expectTheme(restarted, override);
  const reopened = await restarted.firstWindow();
  await openSettings(reopened);
  await expect(reopened.getByRole("radio", { name: override })).toBeChecked();
  await setAppearance(reopened, "system");
  await expectTheme(restarted, "system");
});
