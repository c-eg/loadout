import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from "@playwright/test";
import { runHidden } from "../scripts/hidden-process";
import pkg from "../package.json" with { type: "json" };
import { renameWithTransientLockRetry } from "../src/core/storage/atomic-rename";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import {
  filesIn,
  linkFolder,
  removePath,
} from "../src/core/testing/folder-files";
import { gate } from "../src/core/testing/gate";
import {
  namedSkillFiles,
  collectionFiles,
  pdfToolsFiles,
  pdfToolsLocalChange,
  revisedPdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { isHeadlessLaunch } from "../src/main/headless-mode";
import { loadoutBridgeChannels } from "../src/shared/loadout-bridge";
import {
  createElectronSandbox,
  expectBrand,
  expectNativeControls,
} from "./electron";
import {
  capturePagePng,
  checkForUpdates,
  disableTarget,
  dismissNotifications,
  findSkills,
  installSkill,
  installSkills,
  libraryRow,
  openLibrary,
  openSettings,
  openSkill,
  openTool,
  openUpdates,
  regainFocus,
  setAppearance,
  setSwitch,
  setTargetEnabled,
  showScreen,
  turnOffEverySkill,
  waitForFontsAndFrame,
} from "./loadout-ui";
import {
  environmentWithFakeGitHub,
  expectEarlierCopyUnmanaged,
  expectFreshProfile,
  seedEarlierProfile,
  seedMixedDrift,
  seedUnmanagedNotes,
  signInWithFixture,
} from "./profiles";

let sandbox: Awaited<ReturnType<typeof createElectronSandbox>>;
let homeDir: string;
let userDataDir: string;
let github: FakeGitHub;

test.beforeEach(async () => {
  sandbox = await createElectronSandbox();
  homeDir = sandbox.homeDir;
  userDataDir = join(sandbox.root, "Loadout Development");
  github = await startFakeGitHub();
});

test.afterEach(async () => {
  await Promise.all([sandbox.close(), github.close()]);
});

function isolatedEnvironment(): Record<string, string> {
  return environmentWithFakeGitHub(sandbox, github);
}

async function launchLoadout(
  env = isolatedEnvironment(),
  switches: string[] = [],
  preloads: string[] = []
): Promise<ElectronApplication> {
  return sandbox.launch({ env, switches, preloads });
}

function launchPackagedProfile(env: Record<string, string>) {
  return launchLoadout(
    env,
    [],
    ["-r", join(import.meta.dirname, "packaged-profile.cjs")]
  );
}

function signInEnvironment() {
  const env = isolatedEnvironment();
  delete env.LOADOUT_GITHUB_API_URL;
  delete env.LOADOUT_GITHUB_RAW_URL;
  return env;
}

test("@smoke guards close, reload and quit during a Skill install", async () => {
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await findSkills(page, "acme/pdf-tools");
  await page.getByRole("checkbox", { name: "pdf-tools" }).check();
  const pending = gate();
  github.pauseResponsesUntil(pending.waiting);
  try {
    await page.getByRole("button", { name: "Add 1 Skill" }).click();
    const progress = page.getByRole("progressbar", {
      name: "Files downloaded for pdf-tools",
    });
    await expect(progress).toBeVisible();
    for (const action of ["close", "reload", "quit"]) {
      const prompt = await app.evaluate(
        ({ app: electronApp, BrowserWindow, dialog }, request) =>
          new Promise((resolve) => {
            const win = BrowserWindow.getAllWindows()[0]!;
            dialog.showMessageBoxSync = ((...args: unknown[]) => {
              resolve(args[1]);
              return 0;
            }) as typeof dialog.showMessageBoxSync;
            if (request === "reload") win.webContents.reload();
            else if (request === "quit") electronApp.quit();
            else win.close();
          }),
        action
      );
      expect(prompt).toMatchObject({
        buttons: ["Keep open", "Leave anyway"],
        defaultId: 0,
        cancelId: 0,
      });
      await expect(progress).toBeVisible();
    }
  } finally {
    pending.release();
  }
  await expect(libraryRow(page, "pdf-tools")).toBeVisible();
});

test("@smoke isolates development installs from an earlier profile and real Targets until explicitly opted in", async () => {
  const { env, oldProfile, original, realSkills, before, modified } =
    await seedEarlierProfile(sandbox, github);
  github.publish("acme/slides", { files: slidesFiles });

  const first = await launchLoadout(env);
  const window = await expectFreshProfile(first, userDataDir);
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await first.close();
  const sandboxSkills = join(
    sandbox.root,
    "Loadout Development Targets",
    "claude-code",
    "skills"
  );
  expect(await filesIn(join(sandboxSkills, "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
  expect(await filesIn(realSkills)).toEqual(before);

  const second = await launchLoadout({ ...env, LOADOUT_REAL_TARGETS: "1" });
  const optedIn = await second.firstWindow();
  await openLibrary(optedIn);
  await expect(libraryRow(optedIn, "pdf-tools")).toBeVisible();
  await setTargetEnabled(optedIn, "Claude Code", true);
  await installSkill(optedIn, "acme/slides", "slides");
  await second.close();
  expect(await filesIn(join(realSkills, "slides"))).toEqual(slidesFiles);
  expect(await filesIn(modified)).toEqual({
    ...pdfToolsFiles,
    ...pdfToolsLocalChange,
  });
  expect(await readdir(sandboxSkills)).toEqual(["pdf-tools"]);
  expect(await filesIn(oldProfile)).toEqual(original);
});

// Settings says which folder Loadout copies Skills into.
async function expectSkillsFolder(page: Page, tool: string, folder: string) {
  await openSettings(page);
  await expect(
    page.getByRole("button", { name: `Open folder for ${tool}` })
  ).toHaveAccessibleDescription(folder);
}

test("the packaged profile starts fresh and leaves earlier copies Unmanaged regardless of the development override", async () => {
  const { env, oldProfile, original, realSkills, before } =
    await seedEarlierProfile(sandbox, github);
  env.LOADOUT_REAL_TARGETS = "0";
  const development = await launchLoadout(env);
  const devWindow = await development.firstWindow();
  await setTargetEnabled(devWindow, "Claude Code", true);
  await installSkill(devWindow, "acme/pdf-tools", "pdf-tools");
  await development.close();

  const packaged = await launchPackagedProfile(env);
  const window = await expectFreshProfile(
    packaged,
    join(sandbox.root, "Loadout Desktop")
  );
  await setTargetEnabled(window, "Claude Code", true);
  await expectSkillsFolder(window, "Claude Code", realSkills);
  await expectEarlierCopyUnmanaged(window);
  await openSettings(window);
  await window.getByRole("radio", { name: "Light" }).check();
  await expect(window.getByRole("radio", { name: "System" })).toBeEnabled();
  await packaged.close();

  const reopened = await launchPackagedProfile({
    ...env,
    LOADOUT_REAL_TARGETS: "1",
  });
  const restarted = await reopened.firstWindow();
  await openSettings(restarted);
  await expect(restarted.getByRole("radio", { name: "Light" })).toBeChecked();
  await expect(
    restarted.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
  await expectSkillsFolder(restarted, "Claude Code", realSkills);
  await reopened.close();
  expect(await filesIn(realSkills)).toEqual(before);
  expect(await filesIn(oldProfile)).toEqual(original);
});

test("refuses Linux basic_text storage before requesting a GitHub code", async () => {
  test.skip(process.platform !== "linux", "Linux password store selection");
  const app = await launchLoadout(signInEnvironment(), [
    "--password-store=basic",
  ]);
  await app.evaluate(() => {
    globalThis.fetch = async () => {
      throw new Error("Unexpected request");
    };
  });
  const window = await app.firstWindow();
  await openSettings(window);
  await window.getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(window.getByRole("dialog").getByRole("alert")).toContainText(
    "Secure storage is unavailable"
  );
  await expect(readFile(join(userDataDir, "github.enc"))).rejects.toMatchObject(
    { code: "ENOENT" }
  );
});

test("@smoke protects a GitHub sign-in with Windows safeStorage across restarts and clears it on sign-out", async () => {
  test.skip(
    process.platform !== "win32",
    "Exercises DPAPI without unlocking a desktop keychain."
  );
  const app = await launchPackagedProfile(signInEnvironment());
  await signInWithFixture(app);
  const path = join(sandbox.root, "Loadout Desktop", "github.enc");
  const encrypted = await readFile(path);
  expect(encrypted.includes("ghu_windowsfixture")).toBe(false);
  expect(encrypted.includes("ghr_windowsfixture")).toBe(false);
  await app.close();
  const restarted = await launchPackagedProfile(signInEnvironment());
  await restarted.evaluate(() => {
    const tomorrow = Date.now() + 86400000;
    Date.now = () => tomorrow;
    globalThis.fetch = async (url, init) => {
      if (
        url === "https://github.com/login/oauth/access_token" &&
        new URLSearchParams(String(init?.body)).get("refresh_token") ===
          "ghr_windowsfixture"
      ) {
        return Response.json({
          access_token: "ghu_renewed",
          token_type: "bearer",
          scope: "",
          expires_in: 28800,
          refresh_token: "ghr_renewed",
          refresh_token_expires_in: 15897600,
        });
      }
      if (
        url === "https://api.github.com/repos/acme/missing" &&
        new Headers(init?.headers).get("authorization") === "Bearer ghu_renewed"
      )
        return new Response(null, { status: 404 });
      throw new Error("Unexpected request");
    };
  });
  const reopened = await restarted.firstWindow();
  await openSettings(reopened);
  await expect(reopened.getByText(/Signed in as @octocat/)).toBeVisible();
  await expect(
    reopened.evaluate(() => window.loadout.previewSource("acme/missing"))
  ).rejects.toThrow(/GitHub couldn't find/);
  expect(await readFile(path)).not.toEqual(encrypted);
  await reopened.getByRole("button", { name: "Sign out" }).click();
  await expect(
    reopened.getByRole("button", { name: "Sign in with GitHub" })
  ).toBeVisible();
  await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
});

test("keeps development endpoint overrides anonymous and shows the Loadout version", async () => {
  const window = await (await launchLoadout()).firstWindow();
  await openSettings(window);
  await expect(window.getByRole("alert")).toContainText("isn't configured");
  await expect(
    window.getByText(`Loadout ${pkg.version}`, { exact: true })
  ).toBeVisible();
});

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
  await sandbox.installClaudeCode();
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

async function launchNarrowWindowWithSkillSource() {
  await sandbox.installClaudeCode();
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  return launchLoadout(
    {
      ...isolatedEnvironment(),
      LOADOUT_WINDOW_WIDTH: "640",
      LOADOUT_WINDOW_HEIGHT: "480",
    },
    ["--force-device-scale-factor=1"]
  );
}

async function setPageZoom(app: ElectronApplication, page: Page, zoom: number) {
  const native = await app.browserWindow(page);
  await native.evaluate(
    (win, factor) => win.webContents.setZoomFactor(factor),
    zoom
  );
}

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
  const heading = window.getByRole("heading", { name: "Set up Loadout" });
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
  await window.getByRole("heading", { name: "Set up Loadout" }).waitFor();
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

async function openWithMixedDrift() {
  await sandbox.installClaudeCode();
  await sandbox.installCursor();
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const app = await launchLoadout(
    { ...isolatedEnvironment(), LOADOUT_WINDOW_WIDTH: "640" },
    ["--force-device-scale-factor=1"]
  );
  const window = await app.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await setTargetEnabled(window, "Cursor", true);
  const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await seedMixedDrift(homeDir);
  await regainFocus(window);
  return { app, window, row };
}

async function removePdfTools(page: Page) {
  const skill = await openSkill(page, "pdf-tools");
  const trigger = skill.getByRole("button", { name: /^Remove from Library/ });
  await trigger.press("Enter");
  return {
    trigger,
    confirm: page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remove from Library" }),
  };
}

test("keeps keyboard focus on Retry while a repeated check runs", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  github.simulateRateLimit(1);
  await checkForUpdates(window);
  const retry = window.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeEnabled();
  const responses = gate();
  github.pauseResponsesUntil(responses.waiting);
  try {
    await retry.press("Enter");
    await expect(retry).toBeDisabled();
    await waitForFontsAndFrame(window);
    await expect(retry).toBeFocused();
    await expect(retry).toHaveCSS("opacity", "1");
    await expect(retry).toHaveCSS("outline-style", "dashed");
  } finally {
    responses.release();
  }
});

test("keeps Updates steady throughout a delayed Skill Update Check", async () => {
  const { window } = await openWithMixedDrift();
  await openUpdates(window);
  const main = window.getByRole("main");
  const button = window.getByRole("button", {
    name: /^(Check now|Checking…)$/,
  });
  // Edited and deleted copies are nothing to decide.
  const row = main.locator(".all-clear");
  await expect(row).toBeVisible();
  await window.emulateMedia({ reducedMotion: "no-preference" });
  async function bounds() {
    for (const element of [main, row, button])
      expect(
        await element.evaluate((el) => el.scrollWidth - el.clientWidth)
      ).toBeLessThanOrEqual(0);
    return { row: await row.boundingBox() };
  }
  const before = await bounds();
  const responses = gate();
  github.pauseResponsesUntil(responses.waiting);
  try {
    await button.press("Enter");
    await expect(button).toHaveText("Checking…");
    await expect(button).toBeDisabled();
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("outline-style", "dashed");
    const icon = button.locator("svg");
    await expect(icon).toHaveCSS("animation-name", "spin");
    expect(await bounds()).toEqual(before);
    await window.emulateMedia({ reducedMotion: "reduce" });
    await expect(icon).toHaveCSS("animation-name", "none");
  } finally {
    responses.release();
  }
  await expect(window.getByText("All Skills are up to date.")).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(button).toHaveAccessibleDescription(/^Check again at /);
  expect(await bounds()).toEqual(before);
});

test("reveals the latest notification in a crowded stack and pauses its expiry when scrolled away", async () => {
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const app = await launchLoadout({
    ...isolatedEnvironment(),
    LOADOUT_WINDOW_WIDTH: "640",
    LOADOUT_WINDOW_HEIGHT: "480",
  });
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  // Reserve enough space to push the result below the visible area even
  // after checkForUpdates dismisses earlier notifications.
  await window.addStyleTag({
    content: '.toasts::before { content: ""; height: 240px; }',
  });
  await window.clock.install();
  await checkForUpdates(window);
  const region = window.getByRole("region", { name: "Notifications" });
  const result = region.getByRole("status");
  await expect(result).toBeInViewport({ ratio: 1 });
  await region.evaluate((el) => (el.scrollTop = 0));
  await expect(result).not.toBeInViewport();
  await waitForFontsAndFrame(window);
  await window.clock.fastForward(4100);
  await expect(result).toBeAttached();
  await region.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(result).toBeInViewport({ ratio: 1 });
  await waitForFontsAndFrame(window);
  await window.clock.fastForward(4100);
  await expect(result).toBeHidden();
});

test("expires a completion taller than the stack at high zoom", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await window.clock.install();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(3)
  );
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await window.mouse.move(0, 0);
  const stack = window.getByRole("region", { name: "Notifications" });
  await expect
    .poll(() => stack.evaluate((el) => el.scrollHeight > el.clientHeight))
    .toBe(true);
  await waitForFontsAndFrame(window);
  await window.clock.fastForward(4100);
  await expect(stack).toBeHidden({ timeout: 1000 });
});

test("shows a notification while its empty status is first rendered", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  const firstFrame = await window.locator(".toasts").evaluateHandle((stack) => {
    const sample = { visible: "", status: "" };
    const observer = new MutationObserver(() => {
      const status = stack.querySelector('[role="status"]');
      if (!status) return;
      observer.disconnect();
      requestAnimationFrame(() => {
        sample.visible = status.parentElement!.innerText;
        sample.status = status.textContent;
      });
    });
    observer.observe(stack, { childList: true });
    return sample;
  });
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  const message = "Added pdf-tools to your Library.";
  await expect(window.getByRole("status")).toHaveText(message);
  await waitForFontsAndFrame(window);
  expect(await firstFrame.jsonValue()).toEqual({
    visible: message,
    status: "",
  });
});

test("keeps Settings focus and notification dismissal visible at 500% zoom", async () => {
  github.publish("acme/slides", { files: slidesFiles });
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await installSkill(window, "acme/slides", "slides");
  const { confirm } = await removePdfTools(window);
  await confirm.press("Enter");
  await expect(row).toHaveCount(0);

  await setPageZoom(app, window, 5);
  await waitForFontsAndFrame(window);
  await openSettings(window);
  const heading = window.getByRole("heading", {
    name: "Settings",
    exact: true,
  });
  await expect(heading).toBeFocused();
  const stack = window.getByRole("region", { name: "Notifications" });
  const bounds = (await heading.boundingBox())!;
  expect
    .soft(bounds.y + bounds.height)
    .toBeLessThanOrEqual((await stack.boundingBox())!.y);
  const dismiss = stack
    .getByRole("button", { name: /^Dismiss notification/ })
    .first();
  await dismiss.focus();
  expect((await dismiss.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  await expect(dismiss).toBeInViewport({ ratio: 1, timeout: 1000 });
  await dismiss.click({ trial: true });
});

test("keeps the last action on a page reachable below a persistent notification", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  github.simulateRateLimit();
  await checkForUpdates(window);
  const skill = await openSkill(window, "pdf-tools");
  const dismiss = window.getByRole("button", {
    name: /^Dismiss notification: GitHub/,
  });
  await expect(dismiss).toBeVisible();
  const main = window.getByRole("main");
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await waitForFontsAndFrame(window);
  const remove = skill.getByRole("button", { name: /^Remove from Library/ });
  const bounds = (await remove.boundingBox())!;
  const toast = window.getByRole("region", { name: "Notifications" });
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(
    (await toast.boundingBox())!.y
  );
  await remove.click({ trial: true });
  await remove.focus();
  await window.keyboard.press("Tab");
  await expect(
    toast.getByRole("button", { name: "Sign in with GitHub" })
  ).toBeFocused();
  await window.keyboard.press("Tab");
  await expect(dismiss).toBeFocused();
  await window.keyboard.press("Escape");
  await expect(dismiss).toBeHidden();
  await expect(remove).toBeFocused();
});

test("returns to the same place in a long Library from a Skill's page", async () => {
  const names = Array.from({ length: 20 }, (_, i) => `sample-${10 + i}`);
  github.publish("acme/samples", { files: collectionFiles(names) });
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await installSkills(page, "acme/samples", names);
  await dismissNotifications(page);
  const main = page.getByRole("main");
  const row = libraryRow(page, "sample-24").getByRole("button");
  await row.scrollIntoViewIfNeeded();
  const position = await main.evaluate((el) => el.scrollTop);
  expect(position).toBeGreaterThan(0);
  await row.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "sample-24" })
  ).toBeFocused();
  await expect(main).toHaveJSProperty("scrollTop", 0);
  await page
    .getByRole("article")
    .getByRole("button", { name: "All Skills" })
    .press("Enter");
  await expect(row).toBeFocused();
  await expect(main).toHaveJSProperty("scrollTop", position);
});

test("searches the Library and clears an empty result by keyboard", async () => {
  const { window, row } = await openWithMixedDrift();
  github.publish("acme/slides", { files: slidesFiles });
  const slides = await installSkill(window, "acme/slides", "slides");
  const search = window.getByRole("searchbox", { name: "Search your Skills" });
  await search.fill("FORMS");
  await expect(row).toBeVisible();
  await expect(slides).toBeHidden();
  await search.press("Tab");
  const clear = window.getByRole("button", { name: "Clear search" });
  await expect(clear).toBeFocused();
  await expect(clear).toHaveCSS("outline-style", "solid");
  await window.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(slides).toBeVisible();
  await search.fill("nothing like it");
  await expect(
    window.getByRole("heading", { name: "No Skills match “nothing like it”" })
  ).toBeVisible();
  await window
    .getByRole("button", { name: "Clear search" })
    .last()
    .press("Enter");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(row).toBeVisible();
});

// Nothing may reach past the window or out of its own row.
async function expectFits(page: Page, state: string) {
  await waitForFontsAndFrame(page);
  const overflow = await page
    .locator(
      "header, main, dialog, li, section, form, article, footer, .notice, button, label, select"
    )
    .evaluateAll((elements) =>
      elements
        .filter((el) => {
          if (!el.clientWidth || !el.checkVisibility()) return false;
          const { left, right } = el.getBoundingClientRect();
          return (
            el.scrollWidth > el.clientWidth + 1 ||
            left < -1 ||
            right > innerWidth + 1
          );
        })
        .map((el) => `${el.tagName}.${el.className} ${el.textContent?.trim()}`)
    );
  expect(overflow, state).toEqual([]);
  // Scrolling the document would move the title bar under the native controls.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - innerHeight
    ),
    state
  ).toBeLessThanOrEqual(1);
}

test("fits every page from the smallest window up to 500% zoom", async () => {
  test.slow();
  const { app, window } = await openWithMixedDrift();
  const long = "writing-" + "w".repeat(56);
  const notes = "project-notes-" + "n".repeat(50);
  const folder = join(homeDir, ".claude", "skills", notes);
  await mkdir(folder);
  await writeFile(join(folder, "SKILL.md"), "Local notes");
  github.publish("acme/writing", { files: namedSkillFiles(long) });
  await installSkill(window, "acme/writing", long);
  github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(window);
  await dismissNotifications(window);
  const repository = "acme/" + "presentation".repeat(7) + "tools";
  github.publish(repository, {
    files: {
      "slides/SKILL.md": slidesFiles["SKILL.md"],
      "slides/scripts/collect.py": "print()",
      "other/SKILL.md": namedSkillFiles("other-" + "o".repeat(50))["SKILL.md"],
    },
  });
  const native = await app.browserWindow(window);
  await native.evaluate((win) => win.setSize(640, 480));
  for (const zoom of [1, 2, 3, 5]) {
    await setPageZoom(app, window, zoom);
    await expect
      .poll(() => window.evaluate(() => innerWidth))
      .toBeLessThanOrEqual(Math.ceil(640 / zoom));
    const at = `at ${zoom * 100}%`;
    await openLibrary(window);
    await expect(libraryRow(window, long)).toBeVisible();
    await expectFits(window, `Library ${at}`);
    await openTool(window, "Claude Code");
    await expectFits(window, `AI tool ${at}`);
    await window.getByRole("radio", { name: /^On / }).check();
    await expectFits(window, `What is on in an AI tool ${at}`);
    await openSkill(window, "pdf-tools");
    await expectFits(window, `Skill ${at}`);
    await openUpdates(window);
    await expectFits(window, `Updates ${at}`);
    await openSettings(window);
    await expectFits(window, `Settings ${at}`);
    await findSkills(window, repository);
    await window.getByRole("checkbox", { name: "slides" }).check();
    await window.getByRole("checkbox", { name: "Claude Code" }).check();
    await expectFits(window, `Add Skills ${at}`);
  }
});

test("shows several Skills at once, even in the smallest window", async () => {
  const names = ["code-review", "notes", "pdf-tools", "slides", "writing"];
  github.publish("acme/tools", { files: collectionFiles(names) });
  await sandbox.installClaudeCode();
  const app = await launchLoadout(isolatedEnvironment(), [
    "--force-device-scale-factor=1",
  ]);
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkills(page, "acme/tools", names);
  await dismissNotifications(page);
  const main = page.getByRole("main");
  const rows = main.locator("[data-skill]");
  const win = await app.browserWindow(page);
  for (const [width, height, zoom, complete] of [
    [960, 700, 1, 5],
    [640, 480, 1.25, 3],
  ] as const) {
    await win.evaluate((window, size) => window.setSize(...size), [
      width,
      height,
    ] as const);
    await setPageZoom(app, page, zoom);
    await expect
      .poll(() => page.evaluate(() => [innerWidth, innerHeight]))
      .toEqual([width / zoom, height / zoom]);
    await waitForFontsAndFrame(page);
    const bounds = (await main.boundingBox())!;
    const visible = await rows.evaluateAll(
      (elements, viewport) =>
        elements.filter((el) => {
          const row = el.getBoundingClientRect();
          return (
            row.top >= viewport.y && row.bottom <= viewport.y + viewport.height
          );
        }).length,
      bounds
    );
    expect(
      visible,
      `${width} × ${height} at ${zoom * 100}%`
    ).toBeGreaterThanOrEqual(complete);
  }
});

test("keeps Update reachable above notifications through failure and keyboard retry", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await setPageZoom(app, page, 1.25);
  const names = ["alpha", "bravo", "charlie", "delta"];
  for (const name of names) {
    github.publish(`acme/${name}`, { files: namedSkillFiles(name) });
    await installSkill(page, `acme/${name}`, name);
    github.publish(`acme/${name}`, {
      files: {
        "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Revised.`),
      },
    });
  }
  const repository = "acme/pdf-tools";
  await installSkill(page, repository, "pdf-tools");
  github.publish(repository, { files: revisedPdfToolsFiles });
  await checkForUpdates(page);
  const notice = page.getByRole("region", { name: "Notifications" });
  await notice.hover();
  const update = page.getByRole("button", { name: "Update pdf-tools" });
  async function expectUpdateAboveNotice() {
    await waitForFontsAndFrame(page);
    await expect(update).toBeFocused();
    const button = (await update.boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(
      (await notice.boundingBox())!.y
    );
  }
  await page.getByRole("link", { name: /in pdf-tools/ }).press("Tab");
  await expectUpdateAboveNotice();
  await update.click({ trial: true, timeout: 2000 });
  github.publish(repository, { files: revisedPdfToolsFiles, private: true });
  const pending = gate();
  github.pauseResponsesUntil(pending.waiting);
  try {
    await page.keyboard.press("Enter");
    await expect(update).toBeDisabled();
    await expectUpdateAboveNotice();
  } finally {
    pending.release();
  }
  const error = page.getByRole("alert");
  await expect(error).toContainText("couldn't apply the update");
  await expect(update).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "Updates" })
  ).toBeFocused();
  // The unavailable Source needs a fresh check before its update can be applied.
  github.publish(repository, { files: revisedPdfToolsFiles });
  await finishCooldown(app);
  await page.getByRole("button", { name: "Check now" }).press("Enter");
  await expect(update).toBeEnabled();
  await update.press("Space");
  await expect(update).toHaveCount(0);
  await expect(error).toBeHidden();
  await expect(notice).toContainText("Updated pdf-tools.");
});

test("a modal confirmation isolates the shell and notifications in Chromium's accessibility tree", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  github.simulateRateLimit(3600);
  await checkForUpdates(window);
  const skill = await openSkill(window, "pdf-tools");
  const topBar = window.getByRole("banner", { includeHidden: true });
  const session = await window.context().newCDPSession(window);
  async function exposed() {
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const active = nodes.filter((node) => !node.ignored);
    return {
      banner: active.some((node) => node.role?.value === "banner"),
      navigation: active.some((node) => node.role?.value === "navigation"),
      dismiss: active.some(
        (node) =>
          node.role?.value === "button" &&
          node.name?.value.startsWith("Dismiss notification")
      ),
      dialog: active.some((node) => node.role?.value === "alertdialog"),
    };
  }
  const shell = {
    banner: true,
    navigation: true,
    dismiss: true,
    dialog: false,
  };
  try {
    await expect.poll(exposed).toEqual(shell);
    await expect(topBar).toHaveCSS("-webkit-app-region", "drag");
    await skill
      .getByRole("button", { name: /^Remove from Library/ })
      .press("Enter");
    await expect.poll(exposed).toEqual({
      banner: false,
      navigation: false,
      dismiss: false,
      dialog: true,
    });
    await expect(topBar).toHaveCSS("-webkit-app-region", "no-drag");
    await window.keyboard.press("Escape");
    await expect.poll(exposed).toEqual(shell);
    await expect(topBar).toHaveCSS("-webkit-app-region", "drag");
  } finally {
    await session.detach();
  }
});

function holdWriteFailure(app: ElectronApplication, writeChannel: string) {
  return app.evaluateHandle(({ BrowserWindow }, channel) => {
    const ipc = BrowserWindow.getAllWindows()[0]!.webContents.ipc;
    let fail!: () => void;
    const failure = new Promise<void>((resolve) => {
      fail = resolve;
    });
    ipc.removeHandler(channel);
    ipc.handle(channel, async () => {
      await failure;
      return { ok: false, message: "Test write failure" };
    });
    return fail;
  }, writeChannel);
}

test("keeps the focused removal action in view when an error shifts the page", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  const failRemoval = await holdWriteFailure(
    app,
    loadoutBridgeChannels.removeSkillFromLibrary
  );
  const { trigger, confirm } = await removePdfTools(window);
  await confirm.press("Enter");
  await expect(trigger).toHaveAttribute("aria-disabled", "true");
  await expect(trigger).toBeFocused();
  await failRemoval.evaluate((fail) => fail());
  await expect(window.getByRole("alert")).toContainText("Test write failure");
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });
});

test("returns focus to the Skill switch after asking about its edits", async () => {
  const { window } = await openWithMixedDrift();
  const skill = await openSkill(window, "pdf-tools");
  const trigger = skill.getByRole("switch", { name: "Claude Code" });
  await trigger.press("Space");
  const dialog = window.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await window.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Delete and turn off" })
  ).toBeFocused();
  await window.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await window.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("keeps keyboard focus on Updates above notifications in forced colours at 200% zoom", async () => {
  const { app, window } = await openWithMixedDrift();
  const native = await app.browserWindow(window);
  await native.evaluate((win) => win.setSize(640, 480));
  await setPageZoom(app, window, 2);
  await expect.poll(() => window.evaluate(() => innerWidth)).toBe(320);
  await window.emulateMedia({
    forcedColors: "active",
    reducedMotion: "reduce",
  });
  github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(window);
  await finishCooldown(app);
  github.simulateRateLimit(3600);
  await checkForUpdates(window);
  const notices = window.getByRole("region", { name: "Notifications" });
  await expect(notices.getByRole("alert")).toBeVisible();
  const main = window.getByRole("main");
  await window.getByRole("button", { name: "Check now" }).focus();
  const update = window.getByRole("button", { name: "Update… pdf-tools" });
  for (const action of [
    window.getByRole("link", { name: /^See what changed/ }),
    update,
  ]) {
    await window.keyboard.press("Tab");
    await expect(action).toBeFocused();
    await expect(action).toHaveCSS("outline-style", "solid");
    await waitForFontsAndFrame(window);
    const box = (await action.boundingBox())!;
    // Include the 2px focus outline and its 2px offset at both edges.
    expect(box.y - 4).toBeGreaterThanOrEqual((await main.boundingBox())!.y);
    expect(box.y + box.height + 4).toBeLessThanOrEqual(
      (await notices.boundingBox())!.y
    );
    await action.click({ trial: true });
  }
  await update.press("Enter");
  await window
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel" })
    .press("Enter");
  await expect(update).toBeFocused();
});

test("highlights and opens a repository from anywhere on its row", async () => {
  await sandbox.installClaudeCode();
  github.publish("acme/tools", { files: collectionFiles(["alpha", "beta"]) });
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkills(page, "acme/tools", ["alpha", "beta"]);
  await openTool(page, "Claude Code");
  await page.getByRole("switch", { name: "alpha in Claude Code" }).click();
  const name = page.getByRole("button", { name: "acme/tools", exact: true });
  const band = page.locator(".band", { has: name });
  const background = () =>
    band.evaluate((el) => getComputedStyle(el).backgroundColor);
  const tally = band.getByText("1 of 2 on");
  await expect(tally).toBeVisible();
  await page.mouse.move(0, 0);
  const plain = await background();
  await tally.hover({ force: true });
  await expect.poll(background).not.toBe(plain);
  await expect(name).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(name).toHaveAttribute("aria-expanded", "true");
  await tally.click({ force: true });
  await expect(name).toHaveAttribute("aria-expanded", "false");

  // Its other button is on its own.
  const rest = band.getByRole("button", { name: /^Turn on the other one/ });
  await rest.hover();
  await expect.poll(background).toBe(plain);
  await rest.click();
  await expect(band.getByText("All 2 on")).toBeVisible();
  await expect(name).toHaveAttribute("aria-expanded", "false");
});

test("marks an edited copy in both themes", async () => {
  const { window } = await openWithMixedDrift();
  const skill = await openSkill(window, "pdf-tools");
  const edited = skill.getByText("Edited outside Loadout");
  await window.emulateMedia({ colorScheme: "light" });
  await expect(edited).toHaveCSS("color", "rgb(134, 73, 0)");
  await window.emulateMedia({ colorScheme: "dark" });
  await expect(edited).toHaveCSS("color", "rgb(255, 207, 123)");
});

test("@smoke opens the main window and lists Targets detected by the Core Engine over IPC", async () => {
  await sandbox.installClaudeCode();
  const skillsFolder = join(homeDir, ".claude", "skills");
  await mkdir(skillsFolder);

  const env = isolatedEnvironment();
  const app = await launchLoadout(env);
  const window = await app.firstWindow();
  await openSettings(window);

  if (
    isHeadlessLaunch({
      isPackaged: false,
      env,
      isPlaywright: true,
    })
  ) {
    const windowState = await app.evaluate(({ BrowserWindow }) => {
      const mainWindow = BrowserWindow.getAllWindows()[0];
      return {
        isVisible: mainWindow?.isVisible() ?? false,
        isFocused: mainWindow?.isFocused() ?? false,
      };
    });
    expect(windowState).toEqual({ isVisible: false, isFocused: false });
  }

  const tools = window.getByRole("region", { name: "AI tools" });
  await expect(tools.getByRole("switch")).toHaveCount(1);
  await expect(tools.getByText("Not installed")).toHaveCount(7);
  const opened = await app.evaluateHandle(({ shell }) => {
    const folders: string[] = [];
    shell.openPath = async (path) => {
      folders.push(path);
      return "";
    };
    return folders;
  });
  await tools
    .getByRole("button", { name: "Open folder for Claude Code" })
    .click();
  await expect.poll(() => opened.jsonValue()).toEqual([skillsFolder]);
});

test("@smoke sets up a first AI tool and Skill by keyboard, adding only on confirmation", async () => {
  await sandbox.installClaudeCode();
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const page = await (await launchLoadout()).firstWindow();
  const press = (key: string) => page.keyboard.press(key);
  const claude = page.getByRole("checkbox", { name: "Claude Code" });
  await expect(claude).toBeVisible();
  await expect(claude).not.toBeChecked();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to main content" })
  ).toBeFocused();
  await press("Enter");
  await press("Tab");
  await expect(claude).toBeFocused();
  await press("Space");
  await expect(claude).toBeChecked();
  await press("Tab");
  await expect(
    page.getByRole("textbox", { name: "2. Find your first Skills" })
  ).toBeFocused();
  await page.keyboard.type("acme/pdf-tools");
  await press("Enter");
  const source = page.getByRole("textbox", { name: "GitHub repository" });
  await expect(source).toBeFocused();
  await expect(source).toHaveValue("acme/pdf-tools");
  const skill = page.getByRole("checkbox", { name: "pdf-tools" });
  await expect(skill).toBeVisible();
  await press("Tab");
  await expect(page.getByRole("button", { name: "Find Skills" })).toBeFocused();
  await press("Tab");
  await expect(skill).toBeFocused();
  await press("Space");
  await press("Tab");
  await expect(
    page.getByRole("button", { name: "2 files in pdf-tools" })
  ).toBeFocused();
  await press("Tab");
  const tool = page.getByRole("checkbox", { name: "Claude Code" });
  await expect(tool).toBeFocused();
  await expect(tool).not.toBeChecked();
  await press("Space");
  const installed = join(homeDir, ".claude", "skills");
  await expect(readdir(installed)).rejects.toMatchObject({ code: "ENOENT" });
  await press("Tab");
  const confirm = page.getByRole("button", { name: "Add 1 Skill" });
  await expect(confirm).toBeFocused();
  await expect(confirm).toBeEnabled();
  await press("Enter");
  await expect(libraryRow(page, "pdf-tools")).toContainText("Claude Code");
  await expect(
    page.getByRole("heading", { level: 1, name: "All Skills" })
  ).toBeFocused();
  expect(await readdir(installed)).toEqual(["pdf-tools"]);
});

async function chooseUpdates(page: Page, name: "Let me choose" | "Install it") {
  await page.getByRole("radio", { name }).check();
  await expect(page.getByRole("radio", { name })).toBeEnabled();
}

test("@smoke hands a second launch over to the copy already running", async () => {
  await sandbox.installClaudeCode();
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  const relaunched = app.evaluate(
    ({ app: desktop }) =>
      new Promise((resolve) => desktop.once("second-instance", resolve))
  );
  // Two copies sharing a profile would overwrite each other's changes.
  await runHidden(
    await app.evaluate(() => process.execPath),
    [
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      join(import.meta.dirname, "../out/main/index.js"),
      `--user-data-dir=${sandbox.root}`,
    ],
    10000,
    isolatedEnvironment()
  );
  await relaunched;
  expect(app.windows()).toHaveLength(1);
  await expect(
    page.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
});

test("@smoke Windows sign-in updates a hidden Library and relaunch restores its existing screen", async () => {
  test.skip(process.platform !== "win32");
  const env = { ...isolatedEnvironment(), LOADOUT_HEADLESS: "0" };
  const preload = ["-r", join(import.meta.dirname, "windows-desktop.cjs")];
  const start = (switches: string[] = []) =>
    launchLoadout(env, switches, preload);
  github.publish("acme/tools", { files: pdfToolsFiles });
  await sandbox.installClaudeCode();
  const first = await start();
  const page = await first.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkill(page, "acme/tools", "pdf-tools");
  await openSettings(page);
  const switches = [
    "Start Loadout with Windows",
    "Minimise to tray",
    "Close to tray",
  ];
  for (const name of switches) await setSwitch(page, name, true);
  await chooseUpdates(page, "Install it");
  await first.close();

  github.publish("acme/tools", { files: revisedPdfToolsFiles });
  const requests = github.branchRequests.length;
  const app = await start(["--loadout-sign-in"]);
  const restored = await app.firstWindow();
  const win = await app.browserWindow(restored);
  const visible = () => win.evaluate((window) => window.isVisible());
  const copy = join(homeDir, ".claude", "skills", "pdf-tools", "SKILL.md");
  await expect(libraryRow(restored, "pdf-tools")).toContainText(
    "Updated instructions."
  );
  expect(await readFile(copy, "utf8")).toBe(revisedPdfToolsFiles["SKILL.md"]);
  expect(await visible()).toBe(false);
  const exe = await app.evaluate(() => process.execPath);
  const relaunch = (...args: string[]) =>
    runHidden(
      exe,
      [
        ...preload,
        join(import.meta.dirname, "../out/main/index.js"),
        `--user-data-dir=${sandbox.root}`,
        ...args,
      ],
      10000,
      env
    );
  await relaunch();
  await expect.poll(visible).toBe(true);
  await openSettings(restored);
  for (const name of switches)
    await expect(restored.getByRole("switch", { name })).toBeChecked();
  await win.evaluate((window) => window.close());
  await expect.poll(visible).toBe(false);
  await relaunch();
  await expect.poll(visible).toBe(true);
  await expect(
    restored.getByRole("heading", { name: "Windows" })
  ).toBeVisible();
  expect(github.branchRequests).toHaveLength(requests + 1);
  expect(app.windows()).toHaveLength(1);
  await chooseUpdates(restored, "Let me choose");
  // Reaching the choice can scroll Settings. Start at the top for the
  // heading focus checks below, before scrolling it on purpose.
  const main = restored.getByRole("main");
  await main.evaluate((region) => region.scrollTo(0, 0));
  await win.evaluate((window) => window.close());
  github.publish("acme/tools", {
    files: { ...revisedPdfToolsFiles, guide: "new" },
  });
  await app.evaluate(() => {
    const now = Date.now() + 61_000;
    Date.now = () => now;
  });
  const selectTrayItem = (label: string) =>
    app.evaluate(
      ({ app: desktop }, item) => desktop.emit("test-tray-menu", item),
      label
    );
  await selectTrayItem("Check for Skill Updates");
  await expect
    .poll(() =>
      app.evaluate(({ app: desktop }) =>
        desktop.listenerCount("test-activate-notification")
      )
    )
    .toBe(1);
  expect(await visible()).toBe(false);
  await app.evaluate(({ app: desktop }) =>
    desktop.emit("test-activate-notification")
  );
  await expect.poll(visible).toBe(true);
  await expect(
    restored.getByRole("button", { name: "Update pdf-tools" })
  ).toBeVisible();
  await expect(restored.getByText("1 update available.")).toHaveCount(0);
  for (const [name, heading] of [
    ["Settings", "Settings"],
    ["Library", "All Skills"],
    ["Updates", "Updates"],
  ] as const) {
    await win.evaluate((window) => window.close());
    await expect.poll(visible).toBe(false);
    await selectTrayItem(name);
    await expect.poll(visible).toBe(true);
    await expect(
      restored.getByRole("heading", { level: 1, name: heading })
    ).toBeFocused();
  }
  expect(app.windows()).toHaveLength(1);
  await selectTrayItem("Settings");
  await waitForFontsAndFrame(restored);
  const position = await main.evaluate((region) => {
    region.scrollTo(0, region.scrollHeight);
    return region.scrollTop;
  });
  expect(position).toBeGreaterThan(0);
  await selectTrayItem("Library");
  await expect(
    restored.getByRole("heading", { level: 1, name: "All Skills" })
  ).toBeFocused();
  await selectTrayItem("Settings");
  await expect(
    restored.getByRole("heading", { level: 1, name: "Settings" })
  ).toBeVisible();
  await expect(main).toHaveJSProperty("scrollTop", position);
  await expect(main).toBeFocused();
  // A queued install would normally prompt on close. Explicit exit must not.
  await restored.evaluate(() =>
    window.addEventListener("beforeunload", (event) => event.preventDefault())
  );
  const closed = app.waitForEvent("close");
  await selectTrayItem("Exit Loadout");
  await closed;
  // A stale Windows Run entry cannot opt a damaged profile back in.
  await writeFile(join(userDataDir, "window-settings.json"), "{");
  const before = github.branchRequests.length;
  await relaunch("--loadout-sign-in");
  expect(github.branchRequests).toHaveLength(before);
});

test("@smoke checks on launch and refreshes an open Library after waking and regaining focus", async () => {
  const repository = "acme/tools";
  function publish(description: string) {
    github.publish(repository, {
      files: {
        "SKILL.md": skillMarkdown(
          `name: pdf-tools\ndescription: ${description}`
        ),
      },
    });
  }
  publish("Original.");
  await sandbox.installClaudeCode();
  const first = await launchLoadout();
  const window = await first.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, repository, "pdf-tools");
  await openSettings(window);
  await window
    .getByRole("combobox", { name: "Check for new versions" })
    .selectOption({ label: "Every 6 hours" });
  await chooseUpdates(window, "Install it");
  await first.close();

  publish("Updated on launch.");
  const app = await launchLoadout();
  const page = await app.firstWindow();
  const row = libraryRow(page, "pdf-tools");
  await expect(row.getByText("Updated on launch.")).toBeVisible();
  function afterSixHours(event: "resume" | "focus") {
    return app.evaluate(({ powerMonitor, BrowserWindow }, trigger) => {
      const now = Date.now() + 6 * 3_600_000;
      Date.now = () => now;
      if (trigger === "resume") powerMonitor.emit("resume");
      else BrowserWindow.getAllWindows()[0]!.emit("focus");
    }, event);
  }
  publish("Updated after sleep.");
  await afterSixHours("resume");
  await expect(row.getByText("Updated after sleep.")).toBeVisible();
  const copy = join(homeDir, ".claude", "skills", "pdf-tools", "SKILL.md");
  await writeFile(copy, "My local edits");
  publish("Updated on focus.");
  await afterSixHours("focus");
  await expect(row.getByText("Updated on focus.")).toBeVisible();
  await expect(row).toContainText("Edited in Claude Code");
  expect(await readFile(copy, "utf8")).toBe("My local edits");
});

test("keeps a Target enabled after the app restarts", async () => {
  await sandbox.installClaudeCode();
  const firstRun = await launchLoadout();
  const firstWindow = await firstRun.firstWindow();
  await openSettings(firstWindow);

  await expect(
    firstWindow.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).not.toBeChecked();
  await setTargetEnabled(firstWindow, "Claude Code", true);
  await firstRun.close();
  const secondWindow = await (await launchLoadout()).firstWindow();
  await openSettings(secondWindow);

  await expect(
    secondWindow.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
});

// Advance both clocks together, including the engine's eligibility check.
async function finishCooldown(app: ElectronApplication) {
  const window = await app.firstWindow();
  await openUpdates(window);
  const check = window.getByRole("button", { name: "Check now" });
  await expect(check).toBeDisabled();
  const time = await app.evaluate(() => {
    const next = Date.now() + 60_000;
    Date.now = () => next;
    return next;
  });
  await window.clock.setFixedTime(time);
  await regainFocus(window);
  await expect(check).toBeEnabled();
}

async function selectCollection(
  names: string[],
  existing: string[] = [],
  tools: string[] = ["Claude Code"]
) {
  github.publish("acme/examples", { files: collectionFiles(names) });
  const app = await launchNarrowWindowWithSkillSource();
  for (const name of existing) {
    const folder = join(homeDir, ".claude", "skills", name);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "SKILL.md"), "original");
  }
  const page = await app.firstWindow();
  for (const tool of tools) await setTargetEnabled(page, tool, true);
  await findSkills(page, "acme/examples");
  const all = page.getByRole("checkbox", { name: "Select all new Skills" });
  await all.press("Space");
  for (const name of tools)
    await page.getByRole("checkbox", { name, exact: true }).check();
  return { app, page, all };
}

function ownVersion(page: Page, name: string, tool = "Claude Code") {
  return page.getByRole("radiogroup", {
    name: `${tool}’s own ${name}`,
    exact: true,
  });
}

test("keeps the pinned action steady and asks about a folder that appears late", async () => {
  const names = Array.from({ length: 24 }, (_, i) => "sample-" + (10 + i));
  const { page } = await selectCollection(names);
  const confirm = page.getByRole("button", { name: "Add 24 Skills" });
  await expect(confirm).toBeEnabled();
  const row = page.getByRole("checkbox", { name: "sample-22" });
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  // Inspect the very next paint. Waiting for a locator to settle would miss
  // a flash of the loading state or a temporary shift in the pinned footer.
  const frames = await row.evaluate(async (choice) => {
    if (!(choice instanceof HTMLInputElement))
      throw new Error("Missing Skill checkbox");
    const action = document.querySelector(".add-foot > button")!;
    const samples = [];
    for (let i = 0; i < 12; i++) {
      choice.click();
      await new Promise(requestAnimationFrame);
      samples.push({
        row: choice.getBoundingClientRect().top,
        button: action.getBoundingClientRect().top,
        text: action.textContent?.trim(),
      });
    }
    return samples;
  });
  for (const [index, frame] of frames.entries()) {
    expect(frame).toEqual({
      ...frames[0],
      text: index % 2 ? "Add 24 Skills" : "Add 23 Skills",
    });
  }
  await expect(row).toBeFocused();
  const folder = join(homeDir, ".claude", "skills", "sample-22");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "SKILL.md"), "original");
  await confirm.click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("The folders in your AI tools changed.");
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(confirm).toBeDisabled();
  await expect(
    ownVersion(page, "sample-22").getByRole("radio", { checked: true })
  ).toHaveCount(0);
  expect(await filesIn(folder)).toEqual({ "SKILL.md": "original" });
});

test("a press on Add or Replace all can't cover a folder found in the meantime", async () => {
  const names = Array.from({ length: 5 }, (_, i) => "sample-" + (10 + i));
  const { page } = await selectCollection(names, names.slice(0, 3));
  async function appearDuringPress(button: Locator, name: string) {
    await button.hover();
    await page.mouse.down();
    try {
      const folder = join(homeDir, ".claude", "skills", name);
      await mkdir(folder);
      await writeFile(join(folder, "SKILL.md"), "late");
      await regainFocus(page);
      await expect(ownVersion(page, name)).toBeVisible();
    } finally {
      await page.mouse.up();
    }
  }
  const replaceAll = page.getByRole("button", { name: "Replace all" });
  await appearDuringPress(replaceAll, "sample-13");
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await replaceAll.click();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(4);
  const confirm = page.getByRole("button", {
    name: "Add 5 Skills and replace 4 folders",
  });
  await appearDuringPress(confirm, "sample-14");
  await expect(confirm).toBeDisabled();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(4);
  await page.getByRole("button", { name: "All Skills" }).first().click();
  await expect(
    page.getByRole("heading", { name: "Your Library is empty" })
  ).toBeVisible();
});

async function expectVisibleFocus(choice: Locator) {
  await expect(choice).toBeFocused();
  // A control behind the sticky footer still counts as being in the viewport.
  expect(
    await choice.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(
        document.elementFromPoint(x + width / 2, y + height / 2)
      );
    })
  ).toBe(true);
}

async function tabToVisibleControl(choice: Locator) {
  await choice.page().keyboard.press("Tab");
  await expectVisibleFocus(choice);
}

test("keeps every folder question reachable by keyboard in a small window and at high zoom", async () => {
  const tools = [
    ["Claude Code", ".claude"],
    ["OpenAI Codex", ".agents"],
    ["Cursor", ".cursor"],
    ["GitHub Copilot", ".copilot"],
  ] as const;
  await mkdir(join(homeDir, ".codex"), { recursive: true });
  for (const [, root] of tools.slice(1)) {
    const folder = join(homeDir, root, "skills", "notes");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "SKILL.md"), "original");
  }
  const { app, page } = await selectCollection(
    ["notes", "other"],
    ["notes"],
    tools.map(([name]) => name)
  );
  await expect(
    page.getByText("4 of these folders already exist.")
  ).toBeVisible();
  for (const zoom of [1, 2.5]) {
    await setPageZoom(app, page, zoom);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    await page.getByRole("button", { name: "1 file in notes" }).focus();
    for (const [name] of tools) {
      const group = ownVersion(page, "notes", name);
      const [keep, replace] = await group.getByRole("radio").all();
      await page.keyboard.press("Tab");
      await expect(zoom === 1 ? keep! : replace!).toBeFocused();
      if (zoom === 1) await page.keyboard.press("ArrowRight");
      await expect(replace!).toBeChecked();
      await expectVisibleFocus(replace!);
    }
  }
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("checkbox", { name: "Select all AI tools" })
  ).toBeFocused();
});

test("answers for a long list of existing folders by keyboard in a small window", async () => {
  test.slow();
  const names = Array.from(
    { length: 39 },
    (_, i) => "example-" + String(i).padStart(2, "0")
  );
  const { app, page } = await selectCollection(names, names);
  const main = page.getByRole("main");
  const waiting = page.getByRole("button", { name: "Add 39 Skills" });
  await expect(waiting).toBeDisabled();
  await expect(
    page.getByText("First choose what happens to 39 existing folders.")
  ).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Replace all" }).press("Enter");
  const replace = page.getByRole("button", {
    name: "Add 39 Skills and replace 39 folders",
  });
  await expect(replace).toBeEnabled();
  const middle = ownVersion(page, "example-19");
  await middle.scrollIntoViewIfNeeded();
  await expect(replace).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByText("39 existing folders will be deleted for good.")
  ).toBeInViewport({ ratio: 1 });
  await replace.click({ trial: true });

  await setPageZoom(app, page, 2);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(320);
  await middle.getByRole("radio", { name: "Keep it" }).check();
  const partial = page.getByRole("button", {
    name: "Add 39 Skills and replace 38 folders",
  });
  await expect(partial).toBeEnabled();
  await page.getByRole("checkbox", { name: "example-37" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(
    ownVersion(page, "example-37").getByRole("radio", { name: "Replace it" })
  ).toBeFocused();
  await tabToVisibleControl(page.getByRole("checkbox", { name: "example-38" }));
  await setPageZoom(app, page, 5);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(128);
  await partial.scrollIntoViewIfNeeded();
  expect((await partial.boundingBox())!.height).toBeLessThanOrEqual(
    (await main.boundingBox())!.height
  );
  await expect(partial).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Keep all" }).press("Enter");
  await expect(waiting).toBeEnabled();
  await page.getByRole("button", { name: "All Skills" }).first().press("Enter");
  await expect(
    page.getByRole("heading", { name: "Your Library is empty" })
  ).toBeVisible();
  expect(
    await filesIn(join(homeDir, ".claude", "skills", "example-19"))
  ).toEqual({ "SKILL.md": "original" });
});

test("chooses between folders with the same Skill by keyboard at 200% zoom, then recovers from a failure", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  const local = join(homeDir, ".claude", "skills", "pdf-tools");
  github.publish("acme/collection", {
    files: {
      "beta/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
      "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
      "stable/pdf-tools/reference/forms.md":
        pdfToolsFiles["reference/forms.md"],
      "slides/SKILL.md": slidesFiles["SKILL.md"],
    },
  });
  await setTargetEnabled(page, "Claude Code", true);
  await openLibrary(page);
  await setPageZoom(app, page, 2);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(320);
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await page.getByRole("button", { name: "Add Skills" }).press("Enter");
  const input = page.getByRole("textbox", { name: "GitHub repository" });
  await expect(input).toBeFocused();
  await page.keyboard.type("acme/collection");
  await page.keyboard.press("Enter");
  const all = page.getByRole("checkbox", { name: "Select all new Skills" });
  await expect(all).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(all).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("checkbox", { name: "pdf-tools" })).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "1 file in pdf-tools" })
  ).toBeFocused();
  const folders = page.getByRole("radiogroup", {
    name: "Folder for pdf-tools",
  });
  const beta = folders.getByRole("radio", { name: "beta/pdf-tools" });
  const stable = folders.getByRole("radio", { name: "stable/pdf-tools" });
  await expect(folders.getByRole("radio", { checked: true })).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(beta).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(stable).toBeFocused();
  await expect(stable).toBeChecked();
  await expect(stable).toHaveCSS("outline-style", "solid");
  await expect(
    page.getByRole("button", { name: "2 files in pdf-tools" })
  ).toBeVisible();
  await expectFits(page, "Add Skills in forced colours");
  for (const control of await page
    .getByRole("main")
    .locator("label:has(input), button")
    .filter({ visible: true })
    .all()) {
    const bounds = (await control.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(24);
    expect(bounds.height).toBeGreaterThanOrEqual(24);
  }
  const tool = page.getByRole("checkbox", { name: "Claude Code" });
  await tool.press("Space");
  const confirm = page.getByRole("button", { name: "Add 1 Skill" });
  await expect(confirm).toBeEnabled();
  const responses = gate();
  github.pauseResponsesUntil(responses.waiting);
  try {
    await confirm.press("Enter");
    await expect(
      page.getByRole("progressbar", { name: "Files downloaded for pdf-tools" })
    ).toBeInViewport();
    await expect(
      page.getByRole("heading", { level: 1, name: "All Skills" })
    ).toBeFocused();
    // Appears after the final check, so only the installation can find it.
    await mkdir(local, { recursive: true });
    await writeFile(join(local, "notes.md"), "Local notes");
  } finally {
    responses.release();
  }
  await expect(page.getByRole("alert")).toContainText(
    "already has a folder named pdf-tools"
  );
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Try again: pdf-tools" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "Add Skills" })
  ).toBeFocused();
  await expect(stable).toBeChecked();
  await expect(tool).toBeChecked();
  await tool.press("Space");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(confirm).toHaveAccessibleDescription(
    "It goes in your Library only. You can turn it on later."
  );
  await confirm.press("Enter");
  await expect(libraryRow(page, "pdf-tools")).toBeVisible();
  expect(await filesIn(local)).toEqual({ "notes.md": "Local notes" });
});

test("@smoke adds a Skill from GitHub over IPC, keeps it after a restart and updates it", async () => {
  await sandbox.installClaudeCode();
  const content = skillMarkdown(
    "name: pdf-tools\ndescription: Fill in and merge PDF forms."
  );
  github.publish("acme/pdf-tools", {
    files: { "SKILL.md": content, "scripts/fill_form.py": "print('filling')" },
  });
  const firstRun = await launchLoadout();
  const first = await firstRun.firstWindow();
  await setTargetEnabled(first, "Claude Code", true);
  await findSkills(first, "acme/missing");
  const repository = first.getByRole("textbox", { name: "GitHub repository" });
  await expect(repository).toBeFocused();
  await expect(repository).toHaveAccessibleDescription(
    /can’t see acme\/missing.*Check the spelling.*isn’t available/
  );
  await expect(first.getByRole("button", { name: /sign in/i })).toHaveCount(0);
  await repository.fill("acme/pdf-tools");
  await repository.press("Enter");
  const skill = first.getByRole("checkbox", { name: "pdf-tools" });
  await expect(skill).toHaveAccessibleDescription(
    /AI tools may run its 1 script/
  );
  await skill.check();
  await first.getByRole("checkbox", { name: "Claude Code" }).check();
  await first.getByRole("button", { name: "Add 1 Skill" }).click();
  await expect(libraryRow(first, "pdf-tools")).toContainText("Claude Code");
  const placed = join(homeDir, ".claude", "skills", "pdf-tools");
  expect((await lstat(placed)).isDirectory()).toBe(true);
  const placedSkill = () => readFile(join(placed, "SKILL.md"), "utf8");
  expect(await placedSkill()).toBe(content);
  await firstRun.close();

  const secondRun = await launchLoadout();
  const second = await secondRun.firstWindow();
  const installed = await openSkill(second, "pdf-tools");
  await expect(
    installed.getByRole("link", { name: /^acme\/pdf-tools on GitHub/ })
  ).toBeVisible();
  await expect(
    installed.getByRole("switch", { name: "Claude Code" })
  ).toBeChecked();
  // The scheduled check on launch covered the original revision.
  await finishCooldown(secondRun);
  const revise = (description: string) => {
    const revision = skillMarkdown(
      `name: pdf-tools\ndescription: ${description}`
    );
    github.publish("acme/pdf-tools", { files: { "SKILL.md": revision } });
    return revision;
  };
  const updated = revise("Updated PDF instructions.");
  await checkForUpdates(second);
  await second.getByRole("button", { name: "Update pdf-tools" }).click();
  await expect(
    second.getByRole("heading", { name: "Everything is up to date" })
  ).toBeVisible();
  expect(await placedSkill()).toBe(updated);

  await disableTarget(second, "Claude Code", "keep files");
  expect(await placedSkill()).toBe(updated);
  const latest = revise("New PDF instructions.");
  await finishCooldown(secondRun);
  await checkForUpdates(second);
  await second.getByRole("button", { name: "Update pdf-tools" }).click();
  await openLibrary(second);
  await expect(libraryRow(second, "pdf-tools")).toContainText(
    "New PDF instructions."
  );
  expect(await placedSkill()).toBe(updated);
  await setTargetEnabled(second, "Claude Code", true);
  expect(await placedSkill()).toBe(latest);
});

const claudeFolder = () => join(homeDir, ".claude");
const movedClaudeFolder = () => join(homeDir, ".claude-moved");
const opencodeSkillsFolder = () =>
  join(homeDir, ".config", "opencode", "skills");

// Each way Claude Code becomes unavailable while its saved enabled choice stays
// on, and where its copy of pdf-tools sits in the meantime.
const claudeCodeLifecycles = {
  "its config folder comes back": {
    interrupt: () =>
      renameWithTransientLockRetry(claudeFolder(), movedClaudeFolder(), {
        overwrite: "forbid",
      }),
    recover: () =>
      renameWithTransientLockRetry(movedClaudeFolder(), claudeFolder(), {
        overwrite: "forbid",
      }),
    copyWhileUnavailable: () =>
      join(movedClaudeFolder(), "skills", "pdf-tools"),
  },
  "its Skills Folder clash is resolved": {
    async interrupt() {
      await mkdir(join(homeDir, ".config", "opencode"), { recursive: true });
      await linkFolder(join(claudeFolder(), "skills"), opencodeSkillsFolder());
    },
    recover: () => removePath(opencodeSkillsFolder()),
    copyWhileUnavailable: () => join(claudeFolder(), "skills", "pdf-tools"),
  },
};

for (const [recovery, lifecycle] of Object.entries(claudeCodeLifecycles)) {
  test(`@smoke brings Claude Code's unmodified copy up to date from the Library once ${recovery}`, async () => {
    await mkdir(claudeFolder());
    const original = skillMarkdown(
      "name: pdf-tools\ndescription: Fill in and merge PDF forms."
    );
    github.publish("acme/pdf-tools", { files: { "SKILL.md": original } });
    const app = await launchLoadout();
    const window = await app.firstWindow();
    await setTargetEnabled(window, "Claude Code", true);
    await installSkill(window, "acme/pdf-tools", "pdf-tools");

    await lifecycle.interrupt();
    const updated = skillMarkdown(
      "name: pdf-tools\ndescription: Updated PDF instructions."
    );
    github.publish("acme/pdf-tools", { files: { "SKILL.md": updated } });
    await checkForUpdates(window);
    await window.getByRole("button", { name: "Update pdf-tools" }).click();
    await openLibrary(window);
    await expect(libraryRow(window, "pdf-tools")).toContainText(
      "Updated PDF instructions."
    );
    const unavailableCopy = join(lifecycle.copyWhileUnavailable(), "SKILL.md");
    expect(await readFile(unavailableCopy, "utf8")).toBe(original);

    await lifecycle.recover();
    await regainFocus(window);
    await openSettings(window);
    await expect(
      window.getByRole("switch", { name: "Manage Skills for Claude Code" })
    ).toBeChecked();
    const copy = join(claudeFolder(), "skills", "pdf-tools", "SKILL.md");
    expect(await readFile(copy, "utf8")).toBe(updated);
    await finishCooldown(app);
    await checkForUpdates(window);
    await expect(window.getByText("All Skills are up to date.")).toBeVisible();
    const skill = await openSkill(window, "pdf-tools");
    await expect(
      skill.getByRole("switch", { name: "Claude Code" })
    ).toBeChecked();
  });
}

test("@smoke turns a Skill off and on in a Target, lists Unmanaged Skills, and removes the Skill from the Library over IPC", async () => {
  const skillsFolder = join(homeDir, ".claude", "skills");
  await seedUnmanagedNotes(skillsFolder);
  github.publish("acme/pdf-tools", {
    files: {
      "SKILL.md": skillMarkdown(
        "name: pdf-tools\ndescription: Fill in and merge PDF forms."
      ),
    },
  });
  const window = await (await launchLoadout()).firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  const outside = window
    .getByRole("region", { name: "Added outside Loadout" })
    .getByRole("listitem", { name: /^notes/ });
  await expect(outside).toContainText("Claude Code");
  const skill = await openSkill(window, "pdf-tools");
  await setSwitch(skill, "Claude Code", false);
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes"]);
  await setSwitch(skill, "Claude Code", true);
  expect((await readdir(skillsFolder)).toSorted()).toEqual([
    "notes",
    "pdf-tools",
  ]);

  await skill.getByRole("button", { name: /^Remove from Library/ }).click();
  await window
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove from Library" })
    .click();
  await expect(skill).toHaveCount(0);
  await expect(outside).toBeVisible();
  expect(await readdir(skillsFolder)).toEqual(["notes"]);
});

test("@smoke gives a second AI tool one repository's Skills, takes it back, and catches up with a later Skill over IPC", async () => {
  await sandbox.installClaudeCode();
  await sandbox.installCursor();
  const cursor = join(homeDir, ".cursor", "skills");
  await seedUnmanagedNotes(cursor);
  github.publish("acme/tools", { files: collectionFiles(["alpha", "notes"]) });
  github.publish("acme/later", { files: namedSkillFiles("later") });
  let app = await launchLoadout();
  let window = await app.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkills(window, "acme/tools", ["alpha", "notes"]);
  await setTargetEnabled(window, "Cursor", true);
  await openTool(window, "Cursor");
  const question = window.getByRole("heading", {
    name: "Which Skills should Cursor get?",
  });
  await expect(question).toBeVisible();
  await expect(window.getByRole("radio", { checked: true })).toHaveCount(0);
  async function answer() {
    await window
      .getByRole("radio", { name: /^Everything from some repositories/ })
      .check();
    await window.getByRole("checkbox", { name: /^acme\/tools/ }).check();
    await window.getByRole("button", { name: "Turn on 2 Skills" }).click();
  }
  const notifications = window.getByRole("region", { name: "Notifications" });
  await answer();
  await expect(
    notifications.getByText("Turned on alpha in Cursor.")
  ).toBeVisible();
  await expect(window.getByRole("radio", { name: "On 1" })).toBeVisible();
  await window.getByRole("button", { name: "Undo" }).click();
  await expect(question).toBeVisible();
  expect(await readdir(cursor)).toEqual(["notes"]);

  await answer();
  const own = window.getByRole("region", {
    name: /its own version of 1 Skill/,
  });
  await own.getByRole("radio", { name: "Replace it" }).check();
  await own.getByRole("button", { name: "Replace 1 folder" }).click();
  await expect(
    notifications.getByText("Turned on notes in Cursor.")
  ).toBeVisible();
  expect(await filesIn(cursor)).toEqual(collectionFiles(["alpha", "notes"]));

  await dismissNotifications(window);
  await findSkills(window, "acme/later");
  await window.getByRole("checkbox", { name: "later" }).check();
  await window.getByRole("checkbox", { name: "Claude Code" }).check();
  await window.getByRole("button", { name: "Add 1 Skill" }).click();
  await expect(libraryRow(window, "later")).toContainText("Claude Code");
  await app.close();
  app = await launchLoadout();
  window = await app.firstWindow();
  await openTool(window, "Cursor");
  await window.getByRole("radio", { name: "Off 1" }).check();
  await window.getByRole("switch", { name: "later in Cursor" }).click();
  await expect(window.getByRole("radio", { name: "On 3" })).toBeVisible();
  expect((await readdir(cursor)).toSorted()).toEqual([
    "alpha",
    "later",
    "notes",
  ]);
});

async function openNarrowSettingsWithSkill() {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkill(page, "acme/pdf-tools", "pdf-tools");
  await dismissNotifications(page);
  await openSettings(page);
  const trigger = page.getByRole("switch", {
    name: "Manage Skills for Claude Code",
  });
  const dialog = page.getByRole("alertdialog", {
    name: "Stop managing Claude Code?",
  });
  return {
    app,
    page,
    trigger,
    dialog,
    cancel: dialog.getByRole("button", { name: "Cancel" }),
    leave: dialog.getByRole("button", { name: /^Leave it/ }),
    remove: dialog.getByRole("button", { name: /^Delete it/ }),
  };
}

test("keeps the AI tool's switch in view through a failed clean-up and lets the keyboard retry safely", async () => {
  const { app, page, trigger, cancel, leave, remove } =
    await openNarrowSettingsWithSkill();
  const failCleanup = await holdWriteFailure(
    app,
    loadoutBridgeChannels.removeManagedSkillsFromTarget
  );
  await setPageZoom(app, page, 2);
  await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(2);
  await trigger.press("Space");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-disabled", "true");
  await expect(trigger).toBeFocused();
  await failCleanup.evaluate((fail) => fail());
  await expect(
    page.getByRole("alert").filter({ hasText: "Test write failure" })
  ).toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await expect(trigger).toBeChecked();

  await page.keyboard.press("Space");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(leave).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).not.toBeChecked();
  await expect(trigger).toBeFocused();
  await expect(page.locator('[aria-live="polite"]')).toContainText(
    "Loadout stopped managing Skills for Claude Code."
  );
  expect(
    await filesIn(join(homeDir, ".claude", "skills", "pdf-tools"))
  ).toEqual(pdfToolsFiles);
});

test("keeps the choices about an AI tool's Skills reachable by keyboard at high zoom in forced colours", async () => {
  const { app, page, trigger, dialog, cancel, leave, remove } =
    await openNarrowSettingsWithSkill();
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  for (const zoom of [2, 5]) {
    await setPageZoom(app, page, zoom);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    await trigger.press("Space");
    await expect(cancel).toBeFocused();
    for (const choice of [leave, remove, cancel]) {
      await page.keyboard.press("Tab");
      await expect(choice).toBeFocused();
      await expect(choice).toHaveCSS("outline-style", "solid");
      const box = (await choice.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
      await choice.click({ trial: true });
    }
    await expectFits(page, `Stop managing at ${zoom * 100}%`);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeChecked();
  }
});

test("@smoke deletes unchanged copies when it stops managing an AI tool, then leaves its folder alone", async () => {
  const skillsFolder = join(homeDir, ".claude", "skills");
  await seedUnmanagedNotes(skillsFolder);
  await sandbox.installCursor();
  for (const name of ["pdf-tools", "slides"])
    github.publish(`acme/${name}`, { files: namedSkillFiles(name) });
  const window = await (await launchLoadout()).firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await setTargetEnabled(window, "Cursor", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await installSkill(window, "acme/slides", "slides");
  await writeFile(join(skillsFolder, "slides", "notes.md"), "mine");

  await disableTarget(window, "Claude Code", "clean up");
  await expect(
    window.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeFocused();
  await expect(
    window
      .getByRole("region", { name: "Notifications" })
      .getByRole("status")
      .filter({ hasText: /^Loadout stopped managing Skills/ })
  ).toHaveText(
    "Loadout stopped managing Skills for Claude Code and deleted 1 Skill there. slides was edited there, so Loadout left it in place."
  );
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes", "slides"]);

  const slides = join(skillsFolder, "slides", "SKILL.md");
  const before = await readFile(slides, "utf8");
  github.publish("acme/slides", {
    files: {
      "SKILL.md": skillMarkdown("name: slides\ndescription: New slides."),
    },
  });
  await checkForUpdates(window);
  await window.getByRole("button", { name: "Update slides" }).click();
  await openLibrary(window);
  await expect(libraryRow(window, "slides")).toContainText("New slides.");
  await expect(
    window.getByRole("region", { name: "Added outside Loadout" })
  ).toHaveCount(0);
  const skill = await openSkill(window, "slides");
  await expect(skill.getByRole("switch", { name: "Claude Code" })).toHaveCount(
    0
  );
  expect(await readFile(slides, "utf8")).toBe(before);
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes", "slides"]);
});

test("turns off every Skill in an AI tool on request, still managing it", async () => {
  const skillsFolder = join(homeDir, ".claude", "skills");
  await seedUnmanagedNotes(skillsFolder);
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  github.publish("acme/slides", { files: slidesFiles });
  const window = await (await launchLoadout()).firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await installSkill(window, "acme/slides", "slides");
  expect(await turnOffEverySkill(window, "Claude Code")).toBe(
    "Turned off 2 Skills in Claude Code."
  );
  await window.getByRole("radio", { name: "Off 2" }).check();
  await expect(
    window.getByRole("switch", { name: "pdf-tools in Claude Code" })
  ).not.toBeChecked();
  expect(await readdir(skillsFolder)).toEqual(["notes"]);
});
