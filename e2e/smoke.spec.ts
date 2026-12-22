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
  expandSkillRow,
  installSkill,
  installSkills,
  libraryRow,
  openLibrary,
  openSettings,
  openTargets,
  regainFocus,
  removeAllManagedSkills,
  revealTargetPath,
  setAppearance,
  setSwitch,
  setTargetEnabled,
  showScreen,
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
  await openLibrary(page);
  await page
    .getByRole("button", { name: /^Add (your first Skill|to Library)$/ })
    .click();
  await page
    .getByRole("textbox", { name: "GitHub repository" })
    .fill("acme/pdf-tools");
  await page.getByRole("button", { name: "Find Skill" }).click();
  await expect(page.getByRole("region", { name: "pdf-tools" })).toBeVisible();
  await page.getByRole("button", { name: "Review installation" }).click();
  const pending = gate();
  github.pauseResponsesUntil(pending.waiting);
  try {
    await page.getByRole("button", { name: "Add to Library" }).click();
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
  await revealTargetPath(window, "Claude Code");
  await expect(window.getByText(realSkills, { exact: true })).toBeVisible();
  await setTargetEnabled(window, "Claude Code", true);
  await openLibrary(window);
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
  await openTargets(restarted);
  await revealTargetPath(restarted, "Claude Code");
  await expect(restarted.getByText(realSkills, { exact: true })).toBeVisible();
  await expect(
    restarted.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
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
  await expect(window.getByRole("alert")).toContainText(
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
    window.getByText(`Loadout v${pkg.version}`, { exact: true })
  ).toBeVisible();
});

test("@smoke shows the Loadout brand and adapts the primary action to the system theme", async () => {
  const app = await launchLoadout();
  const window = await app.firstWindow();
  await expectBrand(app, window);

  const choose = window.getByRole("button", { name: "Choose AI Tools" });
  // The banner mounts before the first Library read makes Choose AI Tools available.
  await choose.waitFor();
  await window.emulateMedia({ colorScheme: "light" });
  await expect(choose).toHaveCSS("background-color", "rgb(37, 99, 235)");
  await expect(choose).toHaveCSS("color", "rgb(255, 255, 255)");
  await window.emulateMedia({ colorScheme: "dark" });
  await expect(choose).toHaveCSS("background-color", "rgb(96, 165, 250)");
  await expect(choose).toHaveCSS("color", "rgb(12, 18, 34)");
  await choose.hover();
  await expect(choose).toHaveCSS("background-color", "rgb(125, 183, 255)");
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

  await openLibrary(window);
  const source = window.getByRole("textbox", { name: "GitHub repository" });
  await window.getByRole("button", { name: "Add to Library" }).click();
  await expect(window).toHaveTitle("Add Skill — Loadout");
  await source.fill("acme/pdf-tools");
  await source.press("ControlOrMeta+A");
  await source.pressSequentially("x");
  await expect(source).toHaveValue("x");
  await source.press("ControlOrMeta+Z");
  await expect(source).toHaveValue("acme/pdf-tools");

  await openTargets(window);
  await window
    .getByRole("button", { name: /Other supported AI tools/ })
    .click();
  await waitForFontsAndFrame(window);
  const scrolled = await content.evaluate((region) => {
    region.scrollTo(0, region.scrollHeight);
    return region.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
  expect(await topBar.boundingBox()).toMatchObject({ y: 0, height: 44 });
  expect(await content.boundingBox()).toMatchObject({ y: 44, height: 436 });
  // The unfinished Add Skill flow is still open in the Library.
  await showScreen(window, "Library");
  await expect(source).toHaveValue("acme/pdf-tools");
  await showScreen(window, "AI Tools");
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
  await openTargets(window);
  await window
    .getByRole("button", { name: /Other supported AI tools/ })
    .click();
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
  const heading = window.getByRole("heading", { level: 1, name: "Library" });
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
  await window.getByRole("heading", { level: 1, name: "Library" }).waitFor();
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
  // A Modified copy gives the Library an attention dot in the menu too.
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await writeFile(
    join(homeDir, ".claude", "skills", "pdf-tools", "notes.md"),
    "mine"
  );
  await regainFocus(window);
  await openLibrary(window);
  await expect(
    nav.getByRole("button", { name: "Library", exact: true })
  ).toHaveAccessibleDescription("Skill copies need attention");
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
  for (const [times, screenName, zoomPercent] of [
    [5, "Settings", 158],
    [5, "AI Tools", 249],
    [8, "Settings", 500],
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
      window.getByRole("heading", { name: screenName, exact: true })
    ).toBeFocused();
    await expect(window).toHaveTitle(`${screenName} — Loadout`);
    await expect(menu).toBeHidden();
  }
});

test("reveals exact Skills Folders with a common prefix in both Target groups at high zoom", async () => {
  const prefix = join(
    homeDir,
    "Workspaces",
    "Shared development environment",
    "Team tools"
  );
  const claude = join(prefix, ".claude");
  const opencode = join(prefix, "opencode");
  await mkdir(claude, { recursive: true });
  const app = await launchLoadout(
    {
      ...isolatedEnvironment(),
      CLAUDE_CONFIG_DIR: claude,
      OPENCODE_CONFIG_DIR: opencode,
      LOADOUT_WINDOW_WIDTH: "640",
      LOADOUT_WINDOW_HEIGHT: "480",
    },
    ["--force-device-scale-factor=1"]
  );
  const page = await app.firstWindow();
  await openTargets(page);
  const otherTools = page.getByRole("button", {
    name: /Other supported AI tools/,
  });
  const main = page.getByRole("main");

  async function inspectPath(name: string, folder: string, suffix: string) {
    const row = page.getByRole("listitem", { name, exact: true });
    const path = row.getByRole("code");
    const full = row.getByRole("button", {
      name: "Full path for " + name,
      expanded: false,
    });
    const short = row.getByRole("button", {
      name: "Short path for " + name,
      expanded: true,
    });
    await expect(full).toBeVisible();
    await expect(path).toContainText(join("…", suffix, "skills"));
    expect((await path.innerText()).startsWith(homeDir.slice(0, 2))).toBe(true);
    await full.press("Enter");
    await expect(short).toBeFocused();
    await expect(short).toBeInViewport({ ratio: 1 });
    await expect(short).toHaveCSS("outline-style", "solid");
    await expect(path).toHaveJSProperty("textContent", join(folder, "skills"));
    await expect(path).toHaveCSS("user-select", "text");
    await expect(short).toHaveAccessibleDescription(join(folder, "skills"));
    expect(await path.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true
    );
    const overflow = await main
      .or(page.getByRole("listitem"))
      .evaluateAll((rows) => rows.map((el) => el.scrollWidth - el.clientWidth));
    expect(Math.max(...overflow)).toBe(0);
    await page.keyboard.press("Space");
    await expect(full).toBeFocused();
    await expect(full).toBeInViewport({ ratio: 1 });
    await expect(path).toContainText(join("…", suffix, "skills"));
    await full.click({ trial: true });
  }

  for (const zoom of [2, 1.25]) {
    await setPageZoom(app, page, zoom);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    await inspectPath("Claude Code", claude, ".claude");
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("switch", { name: "Manage Skills for Claude Code" })
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(otherTools).toBeFocused();
    await page.keyboard.press("Space");
    if (zoom === 2) {
      await page.keyboard.press("Tab");
      await expect(
        page.getByRole("button", { name: "Full path for OpenAI Codex" })
      ).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      const antigravity = page.getByRole("listitem", {
        name: "Google Antigravity",
      });
      await expect(antigravity.getByRole("code")).toContainText(
        join("…", ".gemini", "config", "skills")
      );
    }
    await expect(otherTools).toHaveAttribute("aria-expanded", "true");
    await expect(otherTools).toBeFocused();
    await expect(otherTools).toHaveCSS("outline-style", "solid");
    await inspectPath("OpenCode", opencode, "opencode");
    await otherTools.press("Enter");
    await expect(otherTools).toHaveAttribute("aria-expanded", "false");
    await expect(otherTools).toBeFocused();
  }
});

test("keeps Target rows and the cleanup menu within a narrow window at high zoom", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await openTargets(window);
  const trigger = window.getByRole("button", {
    name: "More actions for Claude Code",
  });
  const cleanup = window.getByRole("menuitem", {
    name: "Remove all Managed Skills",
  });
  for (const zoom of [2, 2.5, 3, 5]) {
    await setPageZoom(app, window, zoom);
    await expect
      .poll(() => window.evaluate(() => innerWidth))
      .toBeLessThanOrEqual(Math.ceil(640 / zoom));
    await trigger.press("Enter");
    await expect(cleanup).toBeFocused();
    await expect(cleanup).toBeInViewport({ ratio: 1 });
    await cleanup.click({ trial: true });
    const overflow = await window
      .getByRole("main")
      .evaluate((main) =>
        [
          main,
          ...main.querySelectorAll(
            '.target-row, [role="menu"], [role="menuitem"]'
          ),
        ].map((element) => element.scrollWidth - element.clientWidth)
      );
    expect(Math.max(...overflow), `Horizontal overflow at ${zoom * 100}%`).toBe(
      0
    );
    const menu = (await window.getByRole("menu").boundingBox())!;
    expect(menu.x).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width).toBeLessThanOrEqual(
      await window.getByRole("main").evaluate((main) => main.clientWidth)
    );
    await cleanup.press("Escape");
    await expect(trigger).toBeFocused();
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

async function openLibraryWithMixedDrift() {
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
  await openTargets(window);
  await seedMixedDrift(homeDir);
  await regainFocus(window);
  await openLibrary(window);
  return { app, window, row };
}

test("explains a long GitHub wait on hover and focus without widening the check button", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  const button = window.getByRole("button", {
    name: /Check for Updates|Check again at/,
  });
  const tip = window.getByRole("tooltip");
  const before = await button.boundingBox();
  github.simulateRateLimit(3600);
  await button.press("Enter");
  await expect(button).toContainText(/Check again in (60:00|59:\d\d)/);
  await expect(tip).toBeVisible();
  expect(await button.boundingBox()).toEqual(before);
  await window.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await expect(tip).toBeHidden();
  const signIn = window.getByRole("button", { name: "Sign in with GitHub" });
  await signIn.focus();
  await window.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await button.hover();
  await expect(tip).toBeVisible();
  await window.keyboard.press("Escape");
  await expect(signIn).toBeFocused();
  await expect(tip).toBeHidden();
  await window.mouse.move(0, 0);
  await button.hover();
  await expect(tip).toBeVisible();
  await window.mouse.move(0, 0);
  await button.focus();
  await expect(tip).toBeVisible();
  for (const zoom of [1.5, 2, 3, 5]) {
    await setPageZoom(app, window, zoom);
    await expect
      .poll(() => window.evaluate(() => innerWidth))
      .toBeLessThanOrEqual(Math.ceil(640 / zoom));
    const toast = window.getByRole("region", { name: "Notifications" });
    for (const element of [
      button,
      tip,
      window.locator(".library-actions"),
      toast,
    ]) {
      expect(
        await element.evaluate((el) => el.scrollWidth - el.clientWidth),
        `Overflow at ${zoom}`
      ).toBeLessThanOrEqual(1);
    }
    if (zoom === 1.5) {
      // The focused check keeps its explanation open beside the notification.
      await waitForFontsAndFrame(window);
      const explanation = (await tip.boundingBox())!;
      expect(explanation.y + explanation.height).toBeLessThanOrEqual(
        (await toast.boundingBox())!.y
      );
      await toast
        .getByRole("button", { name: "Sign in with GitHub" })
        .click({ trial: true });
    }
  }
});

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

test("keeps a narrow Library steady throughout a delayed Skill Update Check", async () => {
  const { window, row } = await openLibraryWithMixedDrift();
  await expect(row.getByText("Missing")).toBeVisible();
  await expandSkillRow(row);
  const button = window.getByRole("button", {
    name: /Check for Updates|Checking…|Check again at/,
  });
  const main = window.getByRole("main");
  async function bounds() {
    for (const element of [main, row, button]) {
      expect(
        await element.evaluate((el) => el.scrollWidth - el.clientWidth)
      ).toBeLessThanOrEqual(0);
    }
    return { button: await button.boundingBox(), row: await row.boundingBox() };
  }
  await window.emulateMedia({ reducedMotion: "no-preference" });
  // Leave the whole button visible so focusing it doesn't scroll the list.
  await main.evaluate((el) => el.scrollTo(0, 20));
  expect(await main.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const before = await bounds();
  const add = window.getByRole("button", { name: "Add Skill" });
  expect(before.button!.height).toBe((await add.boundingBox())!.height);
  const responses = gate();
  github.pauseResponsesUntil(responses.waiting);
  try {
    await button.press("Enter");
    await expect(button).toHaveAccessibleName("Checking…");
    await expect(button).toBeDisabled();
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("outline-style", "dashed");
    await expect(button).toHaveCSS("outline-width", "2px");
    await expect(button).toHaveCSS("opacity", "1");
    await window.getByRole("searchbox").focus();
    const icon = button.locator("svg");
    await expect(icon).toHaveCSS("animation-name", "spin");
    expect(await bounds()).toEqual(before);
    await window.emulateMedia({ reducedMotion: "reduce" });
    await expect(icon).toHaveCSS("animation-name", "none");
    expect(await bounds()).toEqual(before);
  } finally {
    responses.release();
  }
  await expect(window.getByText("All Skills are up to date.")).toBeVisible();
  await expect(button).toHaveAccessibleName(/^Check again at /);
  await expect(button).toContainText(/Check again in (1:00|0:\d{2})/);
  await expect(button).toBeDisabled();
  await expect(window.getByRole("searchbox")).toBeFocused();
  expect(await bounds()).toEqual(before);
  await button.focus();
  await expect(button).toHaveCSS("outline-style", "solid");
  await expect(button).toHaveCSS("opacity", "1");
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
  await row.getByRole("button", { name: /^Expand / }).press("Enter");
  await row.getByRole("button", { name: "Remove from Library" }).press("Enter");
  await window
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove from Library" })
    .press("Enter");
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

test("keeps the last Library action reachable below a persistent notification", async () => {
  await sandbox.installClaudeCode();
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const app = await launchLoadout(
    {
      ...isolatedEnvironment(),
      LOADOUT_WINDOW_WIDTH: "640",
      LOADOUT_WINDOW_HEIGHT: "480",
    },
    ["--force-device-scale-factor=1"]
  );
  const window = await app.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await expandSkillRow(row);
  const remove = row.getByRole("button", { name: "Remove from Library" });
  const check = window.getByRole("button", { name: "Check for Updates" });
  await check.focus();
  const before = await row.boundingBox();
  github.simulateRateLimit();
  await check.press("Enter");
  const dismiss = window.getByRole("button", {
    name: /^Dismiss notification: GitHub/,
  });
  await expect(dismiss).toBeVisible();
  await waitForFontsAndFrame(window);
  expect(await row.boundingBox()).toEqual(before);
  const main = window.getByRole("main");
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const removeBounds = (await remove.boundingBox())!;
  const toast = window.getByRole("region", { name: "Notifications" });
  expect(removeBounds.y + removeBounds.height).toBeLessThanOrEqual(
    (await toast.boundingBox())!.y
  );
  await remove.click({ trial: true });
  await remove.focus();
  await window.keyboard.press("Tab");
  const added = toast.getByRole("button", {
    name: /^Dismiss notification: Added pdf-tools/,
  });
  await expect(added).toBeFocused();
  await window.keyboard.press("Tab");
  await expect(
    toast.getByRole("button", { name: "Sign in with GitHub" })
  ).toBeFocused();
  await window.keyboard.press("Tab");
  await expect(dismiss).toBeFocused();
  await window.keyboard.press("Escape");
  await expect(dismiss).toBeHidden();
  await expect(added).toBeFocused();
  await window.keyboard.press("Escape");
  await expect(remove).toBeFocused();
});

test("returns to the same Library position after inspecting a hidden Source failure", async () => {
  const { window, row: pdf } = await openLibraryWithMixedDrift();
  github.publish("acme/slides", { files: slidesFiles });
  const slides = await installSkill(window, "acme/slides", "slides");
  await expandSkillRow(pdf);
  const search = window.getByRole("searchbox");
  await search.fill("pdf");
  await expect(slides).toBeHidden();
  await dismissNotifications(window);
  const main = window.getByRole("main");
  await waitForFontsAndFrame(window);
  const originalHeight = await main.evaluate((el) => el.scrollHeight);
  github.publish("acme/slides", { files: slidesFiles, private: true });
  await checkForUpdates(window);
  const inspect = window.getByRole("button", { name: "View affected Skills" });
  await expect(inspect).toBeInViewport({ ratio: 1 });
  const remove = pdf.getByRole("button", { name: "Remove from Library" });
  await remove.focus();
  await window.keyboard.press("Tab");
  await expect(inspect).toBeFocused();
  await waitForFontsAndFrame(window);
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const position = await main.evaluate((el) => el.scrollTop);
  expect(position).toBeGreaterThan(0);
  await window.keyboard.press("Enter");
  await expect(pdf).toBeHidden();
  await expect(
    slides.getByText(/couldn't find the main branch of acme\/slides/)
  ).toBeVisible();
  await expect(
    window.getByRole("button", { name: "Show all Skills" })
  ).toBeFocused();
  await window.keyboard.press("Enter");
  await expect(search).toHaveValue("pdf");
  await expect(slides).toBeHidden();
  await expect(pdf.getByText("Fill in and merge PDF forms.")).toBeVisible();
  await waitForFontsAndFrame(window);
  expect(await main.evaluate((el) => el.scrollTop)).toBe(position);
  await expect(remove).toBeFocused();
  await expect(remove).toBeInViewport({ ratio: 1 });
  await main.evaluate((el) => el.scrollTo(0, 0));
  await expect
    .poll(() => main.evaluate((el) => el.scrollHeight))
    .toBe(originalHeight);
});

test("filters the Library, toggles matching rows and clears an empty result", async () => {
  const { window, row } = await openLibraryWithMixedDrift();
  github.publish("acme/slides", { files: slidesFiles });
  const slides = await installSkill(window, "acme/slides", "slides");
  github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(window);

  const filters = window.getByRole("group", { name: "Library filters" });
  const search = filters.getByRole("searchbox", {
    name: "Search managed Skills",
  });
  const target = filters.getByRole("combobox", { name: "Filter by AI tool" });
  await expandSkillRow(row);
  await expandSkillRow(slides);
  await expect(row.getByText("Fill in and merge PDF forms.")).toBeVisible();
  await expect(slides.getByText("Build slide decks.")).toBeVisible();
  await setSwitch(slides, "Cursor — slides", false);
  await search.fill("FORMS");
  await expect(slides).toBeHidden();
  await search.press("Tab");
  const clearSearch = filters.getByRole("button", { name: "Clear search" });
  await expect(clearSearch).toBeFocused();
  await expect(clearSearch).toHaveCSS("outline-style", "solid");
  expect(
    await clearSearch.evaluate(
      (button) => getComputedStyle(button.parentElement!).outlineStyle
    )
  ).toBe("none");
  await filters.getByRole("button", { name: "Collapse groups" }).click();
  await expect(row).toBeHidden();
  await filters.getByRole("button", { name: "Clear search" }).click();
  await expect(slides.getByText("Build slide decks.")).toBeVisible();

  await search.fill("Acme");
  await target.selectOption({ label: "Cursor" });
  await expect(slides).toBeHidden();
  await target.selectOption({ label: "Claude Code" });
  await expect(slides).toBeVisible();
  await filters.getByRole("button", { name: "Updates available 1" }).click();
  await expect(row).toBeVisible();
  await expect(slides).toBeHidden();
  await filters.getByRole("button", { name: "All 2" }).click();
  await expect(slides).toBeVisible();
  await filters.getByRole("button", { name: "Needs attention 1" }).click();
  await expect(row).toBeVisible();
  await expect(slides).toBeHidden();
  await search.fill("slides");
  await expect(
    window.getByRole("heading", { name: "No managed Skills match “slides”" })
  ).toBeVisible();
  await expect(search).toBeFocused();
  await window.getByRole("button", { name: "Clear filters" }).click();
  await expect(search).toHaveValue("");
  await expect(target).toHaveValue("");
  await expect(
    filters.getByRole("button", { name: "All 2", pressed: true })
  ).toBeVisible();
  await expect(row).toBeVisible();
  await expect(slides).toBeVisible();

  await search.fill("slides");
  await target.selectOption({ label: "Claude Code" });
  await slides.getByRole("switch", { name: "Claude Code" }).press("Space");
  await expect(
    window.getByRole("button", { name: "Clear filters" })
  ).toBeFocused();
});

async function expectLibraryFits(page: Page) {
  const overflow = await page.getByRole("main").evaluate((content) => {
    const controls = content.querySelectorAll("li, button, a, select");
    return [content, ...controls]
      .filter((el) => {
        if (!el.clientWidth) return false;
        const bounds = el.getBoundingClientRect();
        return (
          el.scrollWidth > el.clientWidth + 1 ||
          bounds.left < 0 ||
          bounds.right > innerWidth
        );
      })
      .map((el) => el.getAttribute("aria-label") ?? el.tagName);
  });
  expect(overflow).toEqual([]);
  // Scrolling the document would move the title bar under the native controls.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - innerHeight
    )
  ).toBeLessThanOrEqual(1);
}

test("keeps short Skill links selectable and long names and Unmanaged actions in bounds at high zoom", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await seedUnmanagedNotes(join(homeDir, ".claude", "skills"));
  await setTargetEnabled(page, "Claude Code", true);
  github.publish("acme/i", { files: namedSkillFiles("i") });
  const short = await installSkill(page, "acme/i", "i");
  expect(
    (await short.getByRole("link").boundingBox())!.width
  ).toBeGreaterThanOrEqual(24);
  const name = "writing-" + "w".repeat(56);
  github.publish("acme/writing", { files: namedSkillFiles(name) });
  const row = await installSkill(page, "acme/writing", name);
  await dismissNotifications(page);
  await expect(
    page.getByRole("button", { name: "Open folder for notes in Claude Code" })
  ).toBeVisible();
  for (const zoom of [2, 5]) {
    await setPageZoom(app, page, zoom);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    await waitForFontsAndFrame(page);
    expect(
      await row
        .getByText(name, { exact: true })
        .evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBeLessThanOrEqual(1);
    await expectLibraryFits(page);
    await page.getByRole("button", { name: "Collapse groups" }).click();
    await expectLibraryFits(page);
    await page.getByRole("button", { name: "Expand groups" }).click();
  }
});

test("a single repository fits five collapsed Skills and an Unmanaged Skill, or four Skills at 125% in the smallest window", async () => {
  const claude = await sandbox.installClaudeCode();
  await sandbox.installCursor();
  await seedUnmanagedNotes(claude);
  const app = await launchLoadout(isolatedEnvironment(), [
    "--force-device-scale-factor=1",
  ]);
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await setTargetEnabled(page, "Cursor", true);
  const names = [
    "code-review",
    "pdf-tools",
    "release-notes",
    "slides",
    "writing",
  ];
  const files: Record<string, string> = {};
  for (const name of names) {
    const skill = name === "pdf-tools" ? pdfToolsFiles : namedSkillFiles(name);
    for (const [path, content] of Object.entries(skill))
      files[`${name}/${path}`] = content;
  }
  github.publish("acme/tools", { files });
  await installSkills(page, "acme/tools", names);
  await dismissNotifications(page);
  await seedMixedDrift(homeDir);
  await regainFocus(page);
  const pdf = libraryRow(page, "pdf-tools");
  await expect(pdf.getByText("Modified")).toBeVisible();
  await expect(pdf.getByText("Missing")).toBeVisible();
  github.publish("acme/tools", {
    files: { ...files, "slides/SKILL.md": slidesFiles["SKILL.md"] },
  });
  await checkForUpdates(page);
  await dismissNotifications(page);
  await expect(
    page.getByRole("button", { name: "Update slides" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Check again at / })
  ).toBeDisabled();

  const main = page.getByRole("main");
  await expect(
    main.getByRole("button", { name: "acme/tools 5 Skills" })
  ).toBeVisible();
  const rows = main.getByRole("listitem");
  const counts = main.getByText("2/2 AI tools", { exact: true });
  await expect(counts).toHaveCount(5);
  await expect(rows).toHaveCount(6);
  const win = await app.browserWindow(page);
  for (const [width, height, zoom, complete] of [
    [960, 700, 1, 6],
    [640, 480, 1.25, 4],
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
    expect(await main.evaluate((el) => el.scrollTop)).toBe(0);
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
    const edges = await counts.evaluateAll((elements) =>
      elements.map((el) => Math.round(el.getBoundingClientRect().right))
    );
    expect(new Set(edges).size).toBe(1);
    await expectLibraryFits(page);
  }
});

test("keeps the next repository heading above the removal notification at high zoom", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  for (const name of ["alpha", "bravo", "charlie"]) {
    github.publish(`repo/${name}`, { files: namedSkillFiles(name) });
    await installSkill(page, `repo/${name}`, name);
    await dismissNotifications(page);
  }
  await setPageZoom(app, page, 2);
  const next = page.getByRole("button", { name: "repo/charlie 1 Skill" });
  await next.press("Enter");
  await page.getByRole("button", { name: "Expand bravo" }).press("Enter");
  await page
    .getByRole("button", { name: /Remove from Library.*bravo/ })
    .press("Enter");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove from Library" })
    .press("Enter");
  const notice = page.getByRole("region", { name: "Notifications" });
  await expect(notice).toBeVisible();
  await expect(next).toBeFocused();
  await waitForFontsAndFrame(page);
  const heading = (await next.boundingBox())!;
  expect(heading.y).toBeGreaterThanOrEqual(0);
  expect(heading.y + heading.height).toBeLessThanOrEqual(
    (await notice.boundingBox())!.y
  );
  await next.click({ trial: true, timeout: 2000 });
  await expect(notice).toBeVisible();
});

test("keeps a collapsed Update reachable above notifications through failure and keyboard retry", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await setPageZoom(app, page, 1.25);
  for (const name of ["code-review", "forms", "notes"]) {
    github.publish(`acme/${name}`, { files: namedSkillFiles(name) });
    await installSkill(page, `acme/${name}`, name);
    await dismissNotifications(page);
  }
  const repository = "acme/pdf-tools";
  const row = await installSkill(page, repository, "pdf-tools");
  github.publish(repository, { files: revisedPdfToolsFiles });
  await checkForUpdates(page);
  const notice = page.getByRole("region", { name: "Notifications" });
  await notice.hover();
  const update = row.getByRole("button", { name: "Update pdf-tools" });
  async function expectUpdateAboveNotice() {
    await waitForFontsAndFrame(page);
    await expect(update).toBeFocused();
    const button = (await update.boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(
      (await notice.boundingBox())!.y
    );
  }
  await row.getByRole("link", { name: /pdf-tools/ }).press("Tab");
  await expectUpdateAboveNotice();
  await update.click({ trial: true, timeout: 2000 });
  await expect(notice).toBeVisible();
  github.publish(repository, { files: revisedPdfToolsFiles, private: true });
  const pending = gate();
  github.pauseResponsesUntil(pending.waiting);
  try {
    await page.keyboard.press("Enter");
    await expect(update).toBeDisabled();
    await expectUpdateAboveNotice();
    await expect(update).toBeInViewport({ ratio: 1 });
  } finally {
    pending.release();
  }
  const error = page.getByRole("alert");
  await expect(error).toContainText("couldn't apply the update");
  const expand = row.getByRole("button", { name: "Expand pdf-tools" });
  await expect(expand).toBeFocused();
  await expect(update).toBeHidden();
  // The unavailable Source needs a fresh check before its update can be applied.
  github.publish(repository, { files: revisedPdfToolsFiles });
  await finishCooldown(app);
  await page.getByRole("button", { name: "Check for Updates" }).press("Enter");
  await expect(update).toBeEnabled();
  await row.getByRole("link", { name: /pdf-tools/ }).press("Tab");
  await expect(update).toBeFocused();
  await page.keyboard.press("Space");
  await expect(update).toBeHidden();
  await expect(expand).toBeFocused();
  await expect(error).toBeHidden();
  await expect(notice).toContainText("Updated pdf-tools in your Library.");
});

test("keeps the Skill name and Update action visible when zooming a narrow Library", async () => {
  const { app, window, row } = await openLibraryWithMixedDrift();
  github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(window);
  await expect(row.getByText("Modified")).toBeVisible();
  await expect(row.getByText("Missing")).toBeVisible();
  const name = row.getByRole("link", {
    name: "pdf-tools (opens in browser)",
    exact: true,
  });
  const update = row.getByRole("button", {
    name: "Update pdf-tools",
    exact: true,
  });
  await window.mouse.move(0, 0);
  await expect(name.locator("svg")).toHaveCSS("opacity", "1");
  await expect(name.locator("svg")).toBeInViewport({ ratio: 1 });
  const countdown = window.getByRole("button", { name: /^Check again at / });
  await update.focus();
  await expect(countdown).toHaveCSS("opacity", "1");
  for (const zoom of [1, 1.25, 1.5]) {
    await setPageZoom(app, window, zoom);
    await expect
      .poll(() =>
        row.evaluate(
          (element) => element.ownerDocument.documentElement.clientWidth
        )
      )
      .toBeLessThanOrEqual(Math.ceil(640 / zoom));
    await expect(countdown.locator("svg")).toBeVisible();
    await expect(countdown).toBeInViewport({ ratio: 1 });
    expect(
      await countdown.evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBeLessThanOrEqual(0);
    await expect(name).toBeInViewport({ ratio: 1 });
    await expect(update).toBeInViewport({ ratio: 1 });
    const text = row.getByText("pdf-tools", { exact: true });
    expect(
      await text.evaluate(
        (element) => element.scrollWidth <= element.clientWidth
      )
    ).toBe(true);
  }
});

test("fits Library, Drift, Add Skill, Targets and Settings in a 640px window", async () => {
  const { window, row } = await openLibraryWithMixedDrift();
  const notes = "project-notes-" + "w".repeat(50);
  const folder = join(homeDir, ".claude", "skills", notes);
  await mkdir(folder);
  await writeFile(join(folder, "SKILL.md"), "Local notes");
  await regainFocus(window);
  await expect(
    window.getByRole("listitem", { name: notes + " in Claude Code" })
  ).toBeVisible();
  github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(window);
  await expandSkillRow(row);
  await expect(row.getByText("2 AI tools need attention")).toBeVisible();

  async function expectFit(screen: string) {
    const overflow = await window
      .locator(
        "header, main, li, section, form, fieldset, [role=group], button"
      )
      .evaluateAll((elements) =>
        elements
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth)
          .map((el) => [
            el.tagName,
            el.getAttribute("aria-label"),
            el.scrollWidth - el.clientWidth,
          ])
      );
    expect(overflow, screen).toEqual([]);
  }
  await expectFit("Library");
  const repo = "acme/" + "presentation".repeat(7) + "tools";
  github.publish(repo, { files: slidesFiles });
  await window.getByRole("button", { name: "Add Skill" }).click();
  await window.getByRole("textbox", { name: "GitHub repository" }).fill(repo);
  await window.getByRole("button", { name: "Find Skill" }).click();
  await expect(window.getByText(repo, { exact: true })).toBeVisible();
  await expectFit("Choose Skills and AI tools");
  await window.getByRole("button", { name: "Review installation" }).click();
  await expect(window.getByText(repo, { exact: true })).toBeVisible();
  await expectFit("Ready to install");
  await openTargets(window);
  await expectFit("AI Tools");
  await openSettings(window);
  await expectFit("Settings");
});

test("a modal confirmation isolates the shell and notifications in Chromium's accessibility tree", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await expandSkillRow(row);
  github.simulateRateLimit(3600);
  await checkForUpdates(window);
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
    await row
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

test("keeps the focused removal action in view when a Library error shifts the rows", async () => {
  const app = await launchLoadout({
    ...isolatedEnvironment(),
    LOADOUT_WINDOW_WIDTH: "640",
    LOADOUT_WINDOW_HEIGHT: "480",
  });
  const window = await app.firstWindow();
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  github.publish("acme/slides", { files: slidesFiles });
  const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await installSkill(window, "acme/slides", "slides");
  await expandSkillRow(row);

  const failRemoval = await holdWriteFailure(
    app,
    loadoutBridgeChannels.removeSkillFromLibrary
  );
  const remove = row.getByRole("button", { name: /^Remove from Library/ });
  await remove.press("Enter");
  await window
    .getByRole("alertdialog")
    .getByRole("button", { name: /^Remove from Library/ })
    .press("Enter");
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  // Reproduce keyboard focus near the bottom edge before the alert appears.
  await expect(remove).toBeFocused();
  await remove.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect(remove).toBeInViewport({ ratio: 1 });
  await failRemoval.evaluate((fail) => fail());
  await expect(window.getByRole("alert")).toContainText("Test write failure");
  await expect(remove).toBeFocused();
  await expect(remove).toBeInViewport({ ratio: 1 });
});

test("returns focus to the Skill switch after checking for local changes", async () => {
  const { window, row } = await openLibraryWithMixedDrift();
  await expandSkillRow(row);
  const trigger = row.getByRole("switch", { name: "Claude Code" });
  await trigger.focus();
  await window.keyboard.press("Space");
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

async function openZoomedDrift() {
  const { app, window, row } = await openLibraryWithMixedDrift();
  await dismissNotifications(window);
  const native = await app.browserWindow(window);
  await native.evaluate((win) => win.setSize(640, 480));
  await setPageZoom(app, window, 2);
  await expect.poll(() => window.evaluate(() => innerWidth)).toBe(320);
  await row.getByRole("button", { name: "Expand pdf-tools" }).press("Enter");
  await expect(row.getByText("2 AI tools need attention")).toBeVisible();
  await waitForFontsAndFrame(window);
  return { app, window, row };
}

test("stacks the original Drift actions at 200% and fits the expanded controls through 500% zoom", async () => {
  const { app, window, row } = await openZoomedDrift();
  const copies = row.getByRole("group", { name: "Active in" });
  for (const target of ["Claude Code", "Cursor"]) {
    const warning = row.getByRole("group", { name: `pdf-tools in ${target}` });
    const message = (await warning.getByRole("paragraph").boundingBox())!;
    const actions = warning.getByRole("button");
    await expect(actions).toHaveCount(2);
    let bottom = message.y + message.height;
    for (const action of await actions.all()) {
      const box = (await action.boundingBox())!;
      expect(box.y).toBeGreaterThan(bottom);
      expect(box.x).toBeCloseTo(message.x, 0);
      expect(box.width).toBeCloseTo(message.width, 0);
      expect(box.height).toBeGreaterThanOrEqual(24);
      bottom = box.y + box.height;
    }
    const toggle = copies.getByRole("switch", {
      name: `${target} — pdf-tools`,
      exact: true,
    });
    await expect(toggle).toBeChecked();
    const box = (await toggle.boundingBox())!;
    expect(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(24);
  }
  for (const element of [window.getByRole("main"), row]) {
    expect(
      await element.evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBe(0);
  }

  const parts = row.getByRole("group").or(copies.locator("label"));
  for (const zoom of [2, 3, 4, 5]) {
    if (zoom > 2) await setPageZoom(app, window, zoom);
    await expect
      .poll(() => window.evaluate(() => innerWidth))
      .toBeLessThanOrEqual(Math.ceil(640 / zoom));
    const frame = (await row.boundingBox())!;
    for (const part of await parts.all()) {
      const box = (await part.boundingBox())!;
      expect(
        box.x + box.width,
        `Drift controls at ${zoom * 100}%`
      ).toBeLessThanOrEqual(frame.x + frame.width);
      expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
        0
      );
    }
  }
});

test("keeps Drift keyboard focus above notifications in forced colours at 200% zoom", async () => {
  const { window, row } = await openZoomedDrift();
  await window.emulateMedia({
    forcedColors: "active",
    reducedMotion: "reduce",
  });
  github.simulateRateLimit(3600);
  await checkForUpdates(window);
  const notices = window.getByRole("region", { name: "Notifications" });
  await expect(notices.getByRole("alert")).toBeVisible();
  const disclosure = row.getByRole("button", { name: "Collapse pdf-tools" });
  await disclosure.focus();
  await window.keyboard.press("Tab");
  await expect(row.getByRole("link")).toBeFocused();
  const modified = row.getByRole("group", { name: "pdf-tools in Claude Code" });
  const missing = row.getByRole("group", { name: "pdf-tools in Cursor" });
  const off = row.getByRole("button", { name: "Turn off pdf-tools in Cursor" });
  const claude = row.getByRole("switch", { name: "Claude Code — pdf-tools" });
  const cursor = row.getByRole("switch", { name: "Cursor — pdf-tools" });
  for (const action of [
    modified.getByRole("button", { name: /^Discard changes/ }),
    modified.getByRole("button", { name: /^Keep local copy/ }),
    missing.getByRole("button", { name: /^Restore/ }),
    off,
    claude,
    cursor,
  ]) {
    await window.keyboard.press("Tab");
    await expect(action).toBeFocused();
    await expect(action).toHaveCSS("outline-style", "solid");
    await waitForFontsAndFrame(window);
    const box = (await action.boundingBox())!;
    // Include the 2px focus outline and its 2px offset at both edges.
    expect(box.y - 4).toBeGreaterThanOrEqual(
      (await window.getByRole("main").boundingBox())!.y
    );
    expect(box.y + box.height + 4).toBeLessThanOrEqual(
      (await notices.boundingBox())!.y
    );
    await action.click({ trial: true });
  }
  await window.keyboard.press("Shift+Tab");
  await expect(claude).toBeFocused();
  await window.keyboard.press("Space");
  const dialog = window.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await window.keyboard.press("Escape");
  await expect(claude).toBeFocused();
  await window.keyboard.press("Shift+Tab");
  await expect(off).toBeFocused();
  await window.keyboard.press("Enter");
  await expect(cursor).not.toBeChecked();
  await expect(disclosure).toBeFocused();
  await disclosure.click({ trial: true });
});

test("distinguishes Modified and Missing copies in both themes", async () => {
  const { window, row } = await openLibraryWithMixedDrift();
  const modified = row.getByText("Modified", { exact: true });
  const missing = row.getByText("Missing", { exact: true });
  await window.emulateMedia({ colorScheme: "light" });
  await expect(modified).toHaveCSS("color", "rgb(134, 73, 0)");
  await expect(missing).toHaveCSS("color", "rgb(163, 33, 72)");
  await window.emulateMedia({ colorScheme: "dark" });
  await expect(modified).toHaveCSS("color", "rgb(255, 207, 123)");
  await expect(missing).toHaveCSS("color", "rgb(255, 180, 198)");

  const targets = row.getByRole("group", { name: "Active in" });
  await expect(targets).toBeHidden();
  await row.getByText("2/2 AI tools").click();
  await expect(row.getByText("2 AI tools need attention")).toBeVisible();
  await expect(targets.getByText("Modified")).toHaveCSS(
    "color",
    "rgb(255, 207, 123)"
  );
  await expect(targets.getByText("Missing")).toHaveCSS(
    "color",
    "rgb(255, 180, 198)"
  );
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(missing).toHaveCount(0);
  await expect(row.getByText("2 AI tools need attention")).toBeHidden();
  await expect(
    row.getByRole("button", { name: "Discard changes" })
  ).toBeEnabled();
  await row.getByRole("button", { name: "Collapse pdf-tools" }).click();
  await expect(modified).toBeVisible();
  await expect(targets).toBeHidden();
});

test("@smoke opens the main window and lists Targets detected by the Core Engine over IPC", async () => {
  const skillsFolder = await sandbox.installClaudeCode();

  const env = isolatedEnvironment();
  const app = await launchLoadout(env);
  const window = await app.firstWindow();
  await openTargets(window);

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

  const detected = window.getByRole("region", {
    name: "Detected on this computer",
  });
  await expect(detected.getByText("Claude Code")).toBeVisible();
  await revealTargetPath(window, "Claude Code");
  await expect(detected.getByText(skillsFolder)).toBeVisible();
});

test("selects a Target path by dragging and opens its Skills Folder only on click", async () => {
  const skillsFolder = await sandbox.installClaudeCode();
  await mkdir(skillsFolder);
  const app = await launchLoadout();
  const window = await app.firstWindow();
  const opened = await app.evaluateHandle(({ shell }) => {
    const folders: string[] = [];
    shell.openPath = async (path) => {
      folders.push(path);
      return "";
    };
    return folders;
  });
  await openTargets(window);
  await revealTargetPath(window, "Claude Code");
  const path = window.getByText(skillsFolder, { exact: true });
  await expect(
    window.getByRole("button", { name: /Open Skills Folder for Claude Code$/ })
  ).toHaveAccessibleName(
    `${skillsFolder} · Open Skills Folder for Claude Code`
  );
  const bounds = await path.boundingBox();
  if (!bounds) throw new Error("Missing Skills Folder path");
  // Drag over the first few characters, staying on line one even if the path wraps.
  await window.mouse.move(bounds.x + 1, bounds.y + 8);
  await window.mouse.down();
  await window.mouse.move(bounds.x + 70, bounds.y + 8, { steps: 6 });
  await window.mouse.up();
  expect(await window.evaluate(() => getSelection()?.toString())).toBeTruthy();
  expect(await opened.jsonValue()).toEqual([]);
  await path.click();
  await expect.poll(() => opened.jsonValue()).toEqual([skillsFolder]);
});

test("@smoke chooses a first Target by keyboard from a Library-only preview and installs only on confirmation", async () => {
  await sandbox.installClaudeCode();
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const page = await (await launchLoadout()).firstWindow();
  const press = (key: string) => page.keyboard.press(key);
  const choose = page.getByRole("button", { name: "Choose AI Tools" });
  const add = page.getByRole("button", { name: "Add to Library" });
  await expect(choose).toBeVisible();
  await press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to main content" })
  ).toBeFocused();
  await press("Enter");
  await press("Tab");
  await expect(choose).toBeFocused();
  await press("Tab");
  await expect(add).toBeFocused();
  await press("Enter");
  const source = page.getByRole("textbox", { name: "GitHub repository" });
  await expect(source).toBeFocused();
  await page.keyboard.type("acme/pdf-tools");
  const pending = gate();
  github.pauseResponsesUntil(pending.waiting);
  try {
    await press("Enter");
    await expect(source).toBeDisabled();
    await expect(source).toBeFocused();
  } finally {
    pending.release();
  }
  const selection = page.getByRole("heading", {
    name: "Choose Skills and AI tools",
  });
  await expect(selection).toBeFocused();
  await press("Tab");
  await expect(choose).toBeFocused();
  await expect(choose).toHaveAccessibleDescription(
    /won’t be installed in an AI tool/
  );
  await press("Enter");
  await expect(
    page.getByRole("heading", { name: "AI Tools", exact: true })
  ).toBeFocused();
  const toggle = page.getByRole("switch", {
    name: "Manage Skills for Claude Code",
  });
  await press("Tab");
  await expect(
    page.getByRole("button", { name: /Open Skills Folder for Claude Code$/ })
  ).toBeFocused();
  // A long sandbox home adds a path disclosure before the switch.
  await waitForFontsAndFrame(page);
  const full = page.getByRole("button", {
    name: "Full path for Claude Code",
    expanded: false,
  });
  if (await full.isVisible()) {
    await press("Tab");
    await expect(full).toBeFocused();
  }
  await press("Tab");
  await expect(toggle).toBeFocused();
  await press("Space");
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeFocused();
  await page
    .getByRole("button", { name: "Library", exact: true })
    .press("Enter");
  await expect(page.getByText("acme/pdf-tools", { exact: true })).toBeVisible();
  const target = page.getByRole("checkbox", { name: "Claude Code" });
  await expect(target).toBeVisible();
  await expect(target).not.toBeChecked();
  const review = page.getByRole("button", { name: "Review installation" });
  await review.press("Shift+Tab");
  await expect(target).toBeFocused();
  await press("Space");
  await press("Tab");
  await expect(review).toBeFocused();
  await expect(review).toBeEnabled();
  await press("Enter");
  await expect(
    page.getByRole("heading", { name: "Ready to install" })
  ).toBeFocused();
  await press("Tab");
  await press("Tab");
  await expect(page.getByRole("button", { name: "Back" })).toBeFocused();
  await press("Tab");
  await expect(
    page.getByRole("button", { name: "Install 1 Skill" })
  ).toBeFocused();
  await press("Enter");
  await expect(libraryRow(page, "pdf-tools")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Expand pdf-tools" })
  ).toBeFocused();
  await page.getByRole("button", { name: "Add Skill" }).click({ trial: true });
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
  for (const name of [...switches, "Auto-apply updates"])
    await setSwitch(page, name, true);
  await first.close();

  github.publish("acme/tools", { files: revisedPdfToolsFiles });
  const requests = github.branchRequests.length;
  const app = await start(["--loadout-sign-in"]);
  const restored = await app.firstWindow();
  const win = await app.browserWindow(restored);
  const visible = () => win.evaluate((window) => window.isVisible());
  const copy = join(homeDir, ".claude", "skills", "pdf-tools", "SKILL.md");
  const updated = libraryRow(restored, "pdf-tools");
  await expandSkillRow(updated);
  await expect(updated.getByText("Updated instructions.")).toBeVisible();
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
    restored.getByRole("heading", { name: "General" })
  ).toBeVisible();
  expect(github.branchRequests).toHaveLength(requests + 1);
  expect(app.windows()).toHaveLength(1);
  await setSwitch(restored, "Auto-apply updates", false);
  // Reaching the switch can scroll Settings. Start at the top for the
  // heading focus checks below. AI Tools covers restoring a scrolled screen.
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
    restored.getByRole("button", { name: /Updates available/, pressed: true })
  ).toBeVisible();
  await expect(restored.getByText("1 update available.")).toHaveCount(0);
  for (const name of ["AI Tools", "Settings", "Library"]) {
    await win.evaluate((window) => window.close());
    await expect.poll(visible).toBe(false);
    await selectTrayItem(name);
    await expect.poll(visible).toBe(true);
    await expect(
      restored.getByRole("heading", { level: 1, name })
    ).toBeFocused();
  }
  await expect(
    restored.getByRole("button", { name: /Updates available/, pressed: true })
  ).toBeVisible();
  expect(app.windows()).toHaveLength(1);
  await selectTrayItem("AI Tools");
  await restored
    .getByRole("button", { name: /Other supported AI tools/ })
    .click();
  await waitForFontsAndFrame(restored);
  const position = await main.evaluate((region) => {
    region.scrollTo(0, region.scrollHeight);
    return region.scrollTop;
  });
  expect(position).toBeGreaterThan(0);
  await selectTrayItem("Library");
  await expect(
    restored.getByRole("heading", { level: 1, name: "Library" })
  ).toBeFocused();
  await selectTrayItem("AI Tools");
  await expect(
    restored.getByRole("heading", { level: 1, name: "AI Tools" })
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
    .getByRole("combobox", { name: "Update check frequency" })
    .selectOption({ label: "Every 6 hours" });
  await setSwitch(window, "Auto-apply updates", true);
  await first.close();

  publish("Updated on launch.");
  const app = await launchLoadout();
  const row = libraryRow(await app.firstWindow(), "pdf-tools");
  await expandSkillRow(row);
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
  await expect(
    row
      .getByRole("group", { name: "Active in" })
      .getByText("Modified", { exact: true })
  ).toBeVisible();
  expect(await readFile(copy, "utf8")).toBe("My local edits");
});

test("keeps a Target enabled after the app restarts", async () => {
  await sandbox.installClaudeCode();
  const firstRun = await launchLoadout();
  const firstWindow = await firstRun.firstWindow();
  await openTargets(firstWindow);

  await expect(
    firstWindow.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).not.toBeChecked();
  await setTargetEnabled(firstWindow, "Claude Code", true);
  await firstRun.close();
  const secondWindow = await (await launchLoadout()).firstWindow();
  await openTargets(secondWindow);

  await expect(
    secondWindow.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
});

// Advance both clocks together, including the engine's eligibility check.
async function finishCooldown(app: ElectronApplication) {
  const window = await app.firstWindow();
  await expect(
    window.getByRole("button", { name: /^Check again at / })
  ).toBeDisabled();
  const time = await app.evaluate(() => {
    const next = Date.now() + 60_000;
    Date.now = () => next;
    return next;
  });
  await window.clock.setFixedTime(time);
  await regainFocus(window);
  await expect(
    window.getByRole("button", { name: "Check for Updates" })
  ).toBeEnabled();
}

async function selectCollection(
  names: string[],
  existing: string[] = [],
  otherTools: string[] = []
) {
  github.publish("acme/examples", { files: collectionFiles(names) });
  const app = await launchNarrowWindowWithSkillSource();
  for (const name of existing) {
    const folder = join(homeDir, ".claude", "skills", name);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "SKILL.md"), "original");
  }
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  for (const tool of otherTools) await setTargetEnabled(page, tool, true);
  await openLibrary(page);
  await page.getByRole("button", { name: /^Add (your first )?Skill$/ }).click();
  const input = page.getByRole("textbox", { name: "GitHub repository" });
  await input.fill("acme/examples");
  await input.press("Enter");
  const all = page.getByRole("checkbox", { name: "Select all Skills" });
  await all.press("Space");
  return { app, page, all };
}

test("a wrapping Skill name keeps the replacement checkbox under the pointer", async () => {
  const name = "review-a-detailed-proposal-for-improving-codebase-architecture";
  const { app, page } = await selectCollection([name, "slides"], [name]);
  await page.getByRole("button", { name: "Review folders" }).click();
  const replace = page.getByRole("checkbox", {
    name: name + ", replace in Claude Code",
  });
  await expect(replace).toBeVisible();
  await page.getByRole("main").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const bounds = (await replace.boundingBox())!;
  await replace.click();
  await expect(replace).toBeChecked();
  expect(await replace.boundingBox()).toEqual(bounds);
  await page.mouse.click(bounds.x + 6, bounds.y + 6);
  await expect(replace).not.toBeChecked();
  expect(await replace.boundingBox()).toEqual(bounds);

  // At 256 CSS pixels the file disclosure moves onto its own line.
  await setPageZoom(app, page, 2.5);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(256);
  await replace.press("Space");
  const main = page.getByRole("main");
  expect(
    await main.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll("label, code, button, section, footer"),
      ].every((node) => node.scrollWidth <= node.clientWidth + 1)
    )
  ).toBe(true);
  await page.getByRole("button", { name: "Back" }).press("Enter");
  const skill = page.getByRole("listitem", { name, exact: true });
  const files = skill.getByText("1 file", { exact: true });
  await files.press("Enter");
  const description = skill.getByText("Test Skill.", { exact: true });
  expect((await files.boundingBox())!.x).toBe(
    (await description.boundingBox())!.x
  );
  expect(
    (await skill.getByText("SKILL.md", { exact: true }).boundingBox())!.x
  ).toBeGreaterThanOrEqual((await files.boundingBox())!.x);
});

test("keeps the sticky action steady and brings a changed plan into view", async () => {
  const names = Array.from({ length: 24 }, (_, i) => "sample-" + (10 + i));
  const { page } = await selectCollection(names);
  const review = page.getByRole("button", { name: "Review installation" });
  await expect(review).toBeEnabled();
  const row = page.getByRole("checkbox", { name: "sample-22" });
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  // Inspect the very next paint. Waiting for a locator to settle would miss
  // a flash of the loading state or a temporary shift in the sticky footer.
  const frames = await row.evaluate(async (choice) => {
    if (!(choice instanceof HTMLInputElement))
      throw new Error("Missing Skill checkbox");
    const main = choice.closest("main")!;
    const action = main.querySelector(".install-footer button")!;
    const summary = main.querySelector(".install-summary strong")!;
    const samples = [];
    for (let i = 0; i < 12; i++) {
      choice.click();
      await new Promise(requestAnimationFrame);
      samples.push({
        row: choice.getBoundingClientRect().top,
        button: action.getBoundingClientRect().top,
        text: summary.textContent?.trim(),
      });
    }
    return samples;
  });
  for (const [index, frame] of frames.entries()) {
    expect(frame).toEqual({
      ...frames[0],
      text: index % 2 ? "24 Skills selected" : "23 Skills selected",
    });
  }
  await expect(row).toBeFocused();
  await review.click();
  const install = page.getByRole("button", { name: "Install 24 Skills" });
  await expect(install).toBeEnabled();
  const folder = join(homeDir, ".claude", "skills", "sample-22");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "SKILL.md"), "original");
  await install.click();
  const alert = page
    .getByRole("alert")
    .filter({ hasText: "Review the updated plan" });
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(alert).toBeFocused();
  await page.getByRole("button", { name: "Review folders" }).click();
  const bulk = page.getByRole("checkbox", {
    name: "Replace all in Claude Code",
  });
  await expect(bulk).not.toBeChecked();
  // A press begun on one folder must not approve a different set on release.
  await bulk.hover();
  await page.mouse.down();
  try {
    const second = join(homeDir, ".claude", "skills", "sample-23");
    await mkdir(second, { recursive: true });
    await writeFile(join(second, "SKILL.md"), "other");
    await regainFocus(page);
    await expect(
      page.getByText("2 existing folders in Claude Code")
    ).toBeVisible();
  } finally {
    await page.mouse.up();
  }
  await expect(bulk).not.toBeChecked();
  await expect(bulk).toBeFocused();
  await bulk.press("Space");
  await expect(bulk).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Install and replace 2 folders" })
  ).toBeVisible();
  expect(await filesIn(folder)).toEqual({ "SKILL.md": "original" });
});

test("a press on Install cannot confirm a plan changed by a background folder check", async () => {
  const names = Array.from({ length: 12 }, (_, i) => "sample-" + (10 + i));
  const { page } = await selectCollection(names, names.slice(0, -1));
  await page.getByRole("button", { name: "Review folders" }).click();
  await page
    .getByRole("checkbox", { name: "Replace all in Claude Code" })
    .check();
  const install = page.getByRole("button", {
    name: "Install and replace 11 folders",
  });
  await install.hover();
  await page.mouse.down();
  try {
    const folder = join(homeDir, ".claude", "skills", "sample-21");
    await mkdir(folder);
    await writeFile(join(folder, "SKILL.md"), "late");
    await regainFocus(page);
    await expect(
      page.getByText("12 existing folders in Claude Code")
    ).toBeVisible();
  } finally {
    await page.mouse.up();
  }
  await expect(install).toBeFocused();
  await expect(install).toBeEnabled();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(
    page.getByRole("button", { name: "Add your first Skill" })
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

test("keeps every matching AI tool reachable by keyboard in a small window and at high zoom", async () => {
  const tools = [
    ["OpenAI Codex", ".agents"],
    ["Cursor", ".cursor"],
    ["GitHub Copilot", ".copilot"],
    ["Google Antigravity", ".gemini/config"],
    ["OpenCode", ".config/opencode"],
  ] as const;
  await mkdir(join(homeDir, ".codex"), { recursive: true });
  for (const [, root] of tools) {
    const folder = join(homeDir, root, "skills", "notes");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "SKILL.md"), "original");
  }
  const names = [
    "notes",
    ...Array.from({ length: 15 }, (_, i) => "example-" + i),
  ];
  const { app, page } = await selectCollection(
    names,
    names,
    tools.map(([name]) => name)
  );
  const buttons = page
    .getByRole("group", { name: "AI tools with existing folders" })
    .getByRole("button");
  for (const zoom of [1, 2.5]) {
    if (zoom !== 1) {
      await page.getByRole("button", { name: "Back" }).click();
      await setPageZoom(app, page, zoom);
      await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    }
    await page.getByRole("button", { name: "Review folders" }).click();
    await expect(buttons).toHaveCount(tools.length + 1);
    for (const button of await buttons.all()) await tabToVisibleControl(button);
    await page.keyboard.press("Enter");
    await expectVisibleFocus(buttons.last());
  }
});

test("reviews a long list of existing folders by keyboard in a small window", async () => {
  const names = Array.from(
    { length: 39 },
    (_, i) => "example-" + String(i).padStart(2, "0")
  );
  const { app, page, all } = await selectCollection(names, names);
  const review = page.getByRole("button", { name: "Review folders" });
  await expect(review).toBeVisible();
  const main = page.getByRole("main");
  const list = page
    .getByRole("group", { name: "Skills in acme/examples" })
    .getByRole("list", { name: "" });
  expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(
    0
  );
  const selection = page.getByRole("heading", {
    name: "Choose Skills and AI tools",
  });
  const folders = page.getByRole("heading", {
    name: "Choose which Skills to overwrite",
  });
  const bulk = page.getByRole("checkbox", {
    name: "Replace all in Claude Code",
  });
  const add = page.getByRole("button", { name: "Add to Library" });
  const back = page.getByRole("button", { name: "Back" });
  const replace = page.getByRole("button", {
    name: "Install and replace 39 folders",
  });
  const tab = () => page.keyboard.press("Tab");

  await all.focus();
  for (const name of names.slice(0, 5)) {
    await tabToVisibleControl(page.getByRole("checkbox", { name }));
    await tab(); // file disclosure
  }
  const last = page.getByRole("checkbox", { name: "example-38" });
  await last.scrollIntoViewIfNeeded();
  await expect(review).toBeInViewport({ ratio: 1 });
  await review.click({ trial: true });
  expect(await main.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await review.press("Enter");
  await expect(folders).toBeFocused();
  await expect(
    page.getByText(
      "Claude Code already has Skills with the same names. Check the ones you want Loadout to replace and manage. Unchecked copies stay untouched.",
      { exact: true }
    )
  ).toBeVisible();
  await expect(main).toHaveJSProperty("scrollTop", 0);
  await expect(add).toBeInViewport({ ratio: 1 });
  await tab();
  await expect(
    page.getByRole("button", { name: /Claude Code/, pressed: true })
  ).toBeFocused();
  await tabToVisibleControl(bulk);
  await page.keyboard.press("Space");
  await expect(bulk).toBeChecked();
  const middle = page.getByRole("checkbox", {
    name: "example-19, replace in Claude Code",
  });
  await middle.scrollIntoViewIfNeeded();
  await expect(replace).toBeInViewport({ ratio: 1 });
  await expect(main.getByText("39 Skills · 1 AI tool")).toBeInViewport({
    ratio: 1,
  });
  await expect(
    main.getByText(/All existing files in 39 folders/)
  ).toBeInViewport({ ratio: 1 });
  await replace.click({ trial: true });

  await back.press("Enter");
  await expect(selection).toBeFocused();
  await expect(main).toHaveJSProperty("scrollTop", 0);
  // Both actions stick to the same corner. A double-click on Review
  // must never carry over to the destructive action on the next page.
  await review.dblclick();
  await expect(folders).toBeFocused();
  await expect(bulk).toBeChecked();
  await page
    .getByRole("button", { name: "Select", exact: true })
    .press("Enter");
  await expect(selection).toBeFocused();
  // Regression: restoring the original set after edits must not leave
  // replacement consent on just the folders that remained selected.
  for (const name of ["example-19", "example-20"]) {
    await page.getByRole("checkbox", { name }).press("Space");
  }
  await expect(page.getByText("37 existing folders to review")).toBeVisible();
  await all.press("Space");
  await expect(page.getByText("39 existing folders to review")).toBeVisible();
  await review.press("Enter");
  await expect(bulk).not.toBeChecked();
  await expect(bulk).not.toBeChecked({ indeterminate: true });
  await expect(add).toBeEnabled();
  await expect(
    main.getByText("All existing folders will be kept.")
  ).toBeVisible();

  await setPageZoom(app, page, 2);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(320);
  await bulk.press("Space");
  await expect(replace).toBeEnabled();
  for (const name of names) {
    const choice = page.getByRole("checkbox", {
      name: name + ", replace in Claude Code",
    });
    await tabToVisibleControl(choice);
    await expect(choice).toBeChecked();
  }
  await page.keyboard.press("Space");
  await expect(bulk).toBeChecked({ indeterminate: true });
  await tab();
  await expect(back).toBeFocused();
  await tab();
  const partial = page.getByRole("button", {
    name: "Install and replace 38 folders",
  });
  await expect(partial).toBeFocused();
  await partial.click({ trial: true });
  await setPageZoom(app, page, 5);
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(128);
  const available = (await main.boundingBox())!.height;
  for (const control of [
    partial,
    page.getByRole("button", { name: /Claude Code/, pressed: true }),
  ]) {
    await control.scrollIntoViewIfNeeded();
    expect((await control.boundingBox())!.height).toBeLessThanOrEqual(
      available
    );
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  await bulk.press("Space");
  await expect(bulk).not.toBeChecked();
  await expect(add).toBeEnabled();
  await page.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "Add your first Skill" })
  ).toBeFocused();
  expect(
    await filesIn(join(homeDir, ".claude", "skills", "example-19"))
  ).toEqual({ "SKILL.md": "original" });
});

test("chooses, skips and inspects competing folders by keyboard at 200% zoom", async () => {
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
  await page
    .getByRole("button", { name: "Add your first Skill" })
    .press("Enter");
  const input = page.getByRole("textbox", { name: "GitHub repository" });
  await expect(input).toBeFocused();
  await page.keyboard.type("acme/collection");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Choose Skills and AI tools" })
  ).toBeFocused();
  const folders = page.getByRole("radiogroup", { name: "pdf-tools" });
  const beta = folders.getByRole("radio", { name: /^beta\// });
  const stable = folders.getByRole("radio", { name: /^stable\// });
  const skip = folders.getByRole("radio", { name: "Skip pdf-tools" });
  const review = page.getByRole("button", { name: "Review installation" });
  await expect(review).toBeDisabled();
  const target = page.getByRole("checkbox", { name: "Claude Code" });
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("checkbox", { name: "Select all Skills" })
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(beta).toBeFocused();
  await expect(beta).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(beta).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(stable).toBeFocused();
  await expect(stable).toBeChecked();
  await expect(beta).not.toBeChecked();
  const row = folders.getByRole("listitem", { name: "stable/pdf-tools" });
  await expect(row).toHaveCSS("outline-style", "solid");
  const main = page.getByRole("main");
  const viewport = (await main.boundingBox())!;
  const focused = (await row.boundingBox())!;
  expect(focused.y - 4).toBeGreaterThanOrEqual(viewport.y);
  expect(focused.y + focused.height + 4).toBeLessThanOrEqual(
    viewport.y + viewport.height
  );
  const description = row.getByText("Fill in and merge PDF forms.");
  const path = row.getByText("stable/pdf-tools", { exact: true });
  const files = row.getByText("2 files");
  await expect(files).toHaveAccessibleName("2 files in stable/pdf-tools");
  expect((await description.boundingBox())!.y).toBeGreaterThan(
    (await path.boundingBox())!.y
  );
  await page.keyboard.press("ArrowRight");
  await expect(skip).toBeChecked();
  await expect(review).toBeDisabled();
  await page.keyboard.press("ArrowUp");
  await expect(stable).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(files).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row.getByText("reference/forms.md")).toBeInViewport({
    ratio: 1,
  });
  const overflow = await main
    .locator(":visible")
    .evaluateAll((elements) =>
      elements
        .filter(
          (el) =>
            el.clientWidth &&
            el.scrollWidth > el.clientWidth + 1 &&
            !(el instanceof HTMLInputElement)
        )
        .map((el) => el.tagName)
    );
  expect(overflow).toEqual([]);
  for (const control of await main
    .locator("label:has(input), summary, button")
    .filter({ visible: true })
    .all()) {
    const bounds = (await control.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(24);
    expect(bounds.height).toBeGreaterThanOrEqual(24);
  }
  await page.keyboard.press("Tab");
  await expect(page.getByRole("checkbox", { name: "slides" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(review).toBeFocused();
  await expect(review).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Ready to install" })
  ).toBeFocused();
  const responses = gate();
  github.pauseResponsesUntil(responses.waiting);
  try {
    await page.getByRole("button", { name: "Install 1 Skill" }).press("Enter");
    await expect(
      page.getByRole("listitem", { name: "Installing pdf-tools" })
    ).toBeFocused();
    await expect(
      page.getByRole("progressbar", { name: "Files downloaded for pdf-tools" })
    ).toBeInViewport();
    await expect(page.getByRole("button", { name: "Add Skill" })).toBeEnabled();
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
  await page.getByRole("button", { name: "Review pdf-tools" }).press("Enter");
  await expect(
    page.getByRole("button", { name: "Review folders" })
  ).toBeFocused();
  await expect(stable).toBeChecked();
  await target.press("Space");
  await expect(target).not.toBeChecked();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await review.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Save to your Library" })
  ).toBeFocused();
  const add = page.getByRole("button", { name: "Add to Library" });
  await expect(add).toHaveAccessibleDescription(/1 Skill · Library only/);
  await add.press("Enter");
  await expect(libraryRow(page, "pdf-tools")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Expand pdf-tools" })
  ).toBeFocused();
  expect(await filesIn(local)).toEqual({ "notes.md": "Local notes" });
});

test("@smoke installs a Skill from a GitHub Source over IPC and keeps it in the Library after restart", async () => {
  await sandbox.installClaudeCode();
  const skillContent = skillMarkdown(
    "name: pdf-tools\ndescription: Fill in and merge PDF forms."
  );
  github.publish("acme/pdf-tools", {
    files: {
      "SKILL.md": skillContent,
      "scripts/fill_form.py": "print('filling')",
    },
  });
  const firstRun = await launchLoadout();
  const firstWindow = await firstRun.firstWindow();

  await setTargetEnabled(firstWindow, "Claude Code", true);
  await openLibrary(firstWindow);
  await firstWindow
    .getByRole("button", { name: "Add your first Skill" })
    .click();
  const repoInput = firstWindow.getByRole("textbox", {
    name: "GitHub repository",
  });
  await repoInput.fill("acme/missing");
  await firstWindow.getByRole("button", { name: "Find Skill" }).click();
  await expect(repoInput).toBeFocused();
  await expect(repoInput).toHaveAccessibleDescription(
    /public repository at acme\/missing.*Check the owner and repository name.*GitHub sign-in is unavailable/
  );
  await expect(
    firstWindow.getByRole("button", { name: /sign in/i })
  ).toHaveCount(0);

  await repoInput.fill("acme/pdf-tools");
  await firstWindow.getByRole("button", { name: "Find Skill" }).click();
  await expect(
    firstWindow.getByRole("region", { name: "pdf-tools" })
  ).toBeVisible();
  await expect(firstWindow.getByRole("note")).toContainText(
    "This Skill includes scripts"
  );

  await expect(
    firstWindow.getByRole("heading", { name: "Choose Skills and AI tools" })
  ).toBeFocused();
  await firstWindow
    .getByRole("button", { name: "Review installation" })
    .click();
  await expect(
    firstWindow.getByRole("heading", { name: "Ready to install" })
  ).toBeFocused();
  await firstWindow.getByRole("button", { name: "Install 1 Skill" }).click();
  await expandSkillRow(libraryRow(firstWindow, "pdf-tools"));
  await expect(
    libraryRow(firstWindow, "pdf-tools").getByRole("switch", {
      name: "Claude Code",
    })
  ).toBeChecked();

  const placedSkill = join(homeDir, ".claude", "skills", "pdf-tools");
  expect((await lstat(placedSkill)).isDirectory()).toBe(true);
  expect(await readFile(join(placedSkill, "SKILL.md"), "utf8")).toBe(
    skillContent
  );

  await firstRun.close();
  const secondRun = await launchLoadout();
  const secondWindow = await secondRun.firstWindow();
  const installed = libraryRow(secondWindow, "pdf-tools");
  await expect(installed).toBeVisible();
  await expandSkillRow(installed);
  await expect(installed.getByText("acme/pdf-tools")).toBeVisible();
  await expect(installed.getByText("Claude Code")).toBeVisible();
  // The scheduled check on launch covered the original revision.
  await finishCooldown(secondRun);
  const updated = skillMarkdown(
    "name: pdf-tools\ndescription: Updated PDF instructions."
  );
  github.publish("acme/pdf-tools", { files: { "SKILL.md": updated } });
  await checkForUpdates(secondWindow);
  const update = installed.getByRole("button", {
    name: "Update pdf-tools",
    exact: true,
  });
  await expect(update).toHaveAccessibleDescription("Update available");
  await update.click();
  await expect(installed.getByText("Updated PDF instructions.")).toBeVisible();
  expect(await readFile(join(placedSkill, "SKILL.md"), "utf8")).toBe(updated);

  await disableTarget(secondWindow, "Claude Code", "keep files");
  expect(await readFile(join(placedSkill, "SKILL.md"), "utf8")).toBe(updated);
  await openLibrary(secondWindow);
  const latest = skillMarkdown(
    "name: pdf-tools\ndescription: New PDF instructions."
  );
  github.publish("acme/pdf-tools", { files: { "SKILL.md": latest } });
  await finishCooldown(secondRun);
  await checkForUpdates(secondWindow);
  await secondWindow.getByRole("button", { name: "Update All" }).click();
  await expect(installed.getByText("New PDF instructions.")).toBeVisible();
  expect(await readFile(join(placedSkill, "SKILL.md"), "utf8")).toBe(updated);
  await setTargetEnabled(secondWindow, "Claude Code", true);
  expect(await readFile(join(placedSkill, "SKILL.md"), "utf8")).toBe(latest);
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
    const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");

    await lifecycle.interrupt();
    const updated = skillMarkdown(
      "name: pdf-tools\ndescription: Updated PDF instructions."
    );
    github.publish("acme/pdf-tools", { files: { "SKILL.md": updated } });
    await checkForUpdates(window);
    await row
      .getByRole("button", { name: "Update pdf-tools", exact: true })
      .click();
    await expandSkillRow(row);
    await expect(row.getByText("Updated PDF instructions.")).toBeVisible();
    const unavailableCopy = join(lifecycle.copyWhileUnavailable(), "SKILL.md");
    expect(await readFile(unavailableCopy, "utf8")).toBe(original);

    await lifecycle.recover();
    await regainFocus(window);
    await openTargets(window);
    await expect(
      window.getByRole("switch", { name: "Manage Skills for Claude Code" })
    ).toBeChecked();
    const copy = join(claudeFolder(), "skills", "pdf-tools", "SKILL.md");
    expect(await readFile(copy, "utf8")).toBe(updated);
    await openLibrary(window);
    await finishCooldown(app);
    await checkForUpdates(window);
    await expect(window.getByText("All Skills are up to date.")).toBeVisible();
    await expect(
      row.getByRole("switch", { name: "Claude Code" })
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
  const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await expandSkillRow(row);
  await expect(row.getByRole("switch", { name: "Claude Code" })).toBeChecked();
  await setSwitch(row, "Claude Code — pdf-tools", false);
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes"]);
  await setSwitch(row, "Claude Code — pdf-tools", true);
  expect((await readdir(skillsFolder)).toSorted()).toEqual([
    "notes",
    "pdf-tools",
  ]);

  await expect(
    window
      .getByRole("region", { name: "Unmanaged Skills" })
      .getByRole("listitem", { name: "notes in Claude Code" })
  ).toBeVisible();

  await row.getByRole("button", { name: "Remove from Library" }).click();
  await window
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove from Library" })
    .click();
  await expect(row).toHaveCount(0);
  expect(await readdir(skillsFolder)).toEqual(["notes"]);
});

test("@smoke gives a second Target one repository's Skills, replaces its own copy and catches up with a later Skill over IPC", async () => {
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

  const choose = window.getByRole("button", {
    name: "Choose Skills for Cursor",
  });
  await choose.press("Enter");
  const question = window.getByRole("alertdialog", {
    name: "Which Skills should Cursor get?",
  });
  const answers = question.getByRole("radio");
  await expect(answers.first()).toBeFocused();
  await expect(question.getByRole("radio", { checked: true })).toHaveCount(0);
  await window.keyboard.press("Shift+Tab");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await window.keyboard.press("Tab");
  await expect(answers.first()).toBeFocused();
  await question
    .getByRole("radio", { name: "Everything from some repositories" })
    .check();
  await question.getByRole("checkbox", { name: /^acme\/tools/ }).check();
  await question.getByRole("button", { name: "Turn on 2 Skills" }).click();

  const own = window.getByRole("alertdialog", {
    name: "Cursor already has its own notes",
  });
  await own.getByRole("checkbox", { name: "notes, replace in Cursor" }).check();
  await own.getByRole("button", { name: "Replace 1 folder" }).click();
  await expect(
    window
      .getByRole("region", { name: "Notifications" })
      .getByText("Turned on notes in Cursor.")
  ).toBeVisible();
  await expect(window.getByRole("listitem", { name: "Cursor" })).toContainText(
    "New Skills from acme/tools turn on here too."
  );
  await expect(choose).toBeFocused();
  expect(await filesIn(cursor)).toEqual(collectionFiles(["alpha", "notes"]));

  await dismissNotifications(window);
  await installSkill(window, "acme/later", "later");
  await app.close();
  app = await launchLoadout();
  window = await app.firstWindow();
  await window
    .getByRole("combobox", { name: "Filter by AI tool" })
    .selectOption({ label: "Cursor" });
  await window.getByRole("button", { name: "Not active 1" }).click();
  await window
    .getByRole("button", { name: "Turn on 1 from acme/later in Cursor" })
    .click();
  await expect(
    window.getByRole("heading", {
      name: "Every managed Skill is active in Cursor",
    })
  ).toBeVisible();
  expect((await readdir(cursor)).toSorted()).toEqual([
    "alpha",
    "later",
    "notes",
  ]);
});

async function openNarrowTargetsWithManagedSkill() {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkill(page, "acme/pdf-tools", "pdf-tools");
  await dismissNotifications(page);
  await openTargets(page);
  const trigger = page.getByRole("switch", {
    name: "Manage Skills for Claude Code",
  });
  const dialog = page.getByRole("alertdialog", {
    name: "Stop managing Skills for Claude Code?",
  });
  return { app, page, trigger, dialog };
}

test("keeps the Target switch in view during failed disable cleanup and lets the keyboard retry safely", async () => {
  const { app, page, trigger, dialog } =
    await openNarrowTargetsWithManagedSkill();
  const failCleanup = await holdWriteFailure(
    app,
    loadoutBridgeChannels.removeManagedSkillsFromTarget
  );
  await setPageZoom(app, page, 2);
  await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(2);
  await trigger.press("Space");
  const keep = dialog.getByRole("radio", { name: "Keep all files" });
  await expect(keep).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Stop and delete unchanged copies" })
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-disabled", "true");
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await failCleanup.evaluate((fail) => fail());
  await expect(page.getByRole("alert")).toContainText("Test write failure");
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await expect(trigger).toBeChecked();

  await page.keyboard.press("Space");
  await expect(keep).toBeFocused();
  await expect(keep).toBeChecked();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Stop and keep files" })
  ).toBeFocused();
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

test("keeps the disable file choices and confirmation reachable by keyboard at high zoom in forced colours", async () => {
  const { app, page, trigger, dialog } =
    await openNarrowTargetsWithManagedSkill();
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  const keep = dialog.getByRole("radio", { name: "Keep all files" });
  const remove = dialog.getByRole("radio", { name: "Delete unchanged copies" });
  const confirm = dialog.getByRole("button", {
    name: "Stop and delete unchanged copies",
  });
  for (const zoom of [2, 5]) {
    await setPageZoom(app, page, zoom);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    await trigger.press("Space");
    await expect(keep).toBeFocused();
    await expect(keep).toBeChecked();
    await page.keyboard.press("ArrowDown");
    await expect(remove).toBeFocused();
    await expect(remove).toBeChecked();
    await expect(keep).not.toBeChecked();
    await expect(remove).toHaveCSS("outline-style", "solid");
    await expect(remove).toBeInViewport({ ratio: 1 });
    await expect(
      dialog.getByText("Delete unchanged copies", { exact: true })
    ).toBeInViewport({ ratio: 1 });
    await expect(confirm).toBeVisible();
    const rows = dialog.locator("label, button");
    for (const row of await rows.all()) {
      const box = (await row.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
    }
    const overflow = await dialog.evaluate((modal) =>
      [modal, ...modal.querySelectorAll("label, button")].map(
        (row) => row.scrollWidth - row.clientWidth
      )
    );
    expect(Math.max(...overflow)).toBe(0);
    await page.keyboard.press("Shift+Tab");
    await expect(confirm).toBeFocused();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await confirm.click({ trial: true });
    await page.keyboard.press("Tab");
    await expect(remove).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeChecked();
  }
});

test("@smoke cleans up unmodified managed copies when disabling a Target, then leaves its Skills Folder alone while it is disabled", async () => {
  const skillsFolder = join(homeDir, ".claude", "skills");
  await seedUnmanagedNotes(skillsFolder);
  await sandbox.installCursor();
  for (const name of ["pdf-tools", "slides"]) {
    github.publish(`acme/${name}`, {
      files: {
        "SKILL.md": skillMarkdown(`name: ${name}\ndescription: The ${name}.`),
      },
    });
  }
  const window = await (await launchLoadout()).firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await setTargetEnabled(window, "Cursor", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  const slides = await installSkill(window, "acme/slides", "slides");
  await writeFile(join(skillsFolder, "slides", "notes.md"), "mine");

  await openTargets(window);
  const trigger = window.getByRole("switch", {
    name: "Manage Skills for Claude Code",
  });
  await trigger.press("Space");
  const dialog = window.getByRole("alertdialog", {
    name: "Stop managing Skills for Claude Code?",
  });
  await expect(
    dialog.getByRole("radio", { name: "Keep all files" })
  ).toBeFocused();
  await window.keyboard.press("ArrowDown");
  await window.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await window.keyboard.press("Enter");
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeChecked();
  await disableTarget(window, "Claude Code", "clean up");
  await expect(trigger).toBeFocused();
  await expect(
    window
      .getByRole("region", { name: "Notifications" })
      .getByRole("status")
      .filter({ hasText: /^Loadout stopped managing Skills/ })
  ).toHaveText(
    "Loadout stopped managing Skills for Claude Code and removed 1 Managed Skill. Its copy of slides has changes made outside Loadout, so Loadout left it in place."
  );
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes", "slides"]);

  const before = await readFile(
    join(skillsFolder, "slides", "SKILL.md"),
    "utf8"
  );
  github.publish("acme/slides", {
    files: {
      "SKILL.md": skillMarkdown("name: slides\ndescription: New slides."),
    },
  });
  await openLibrary(window);
  await checkForUpdates(window);
  await slides
    .getByRole("button", { name: "Update slides", exact: true })
    .click();
  await expandSkillRow(slides);
  await expect(slides.getByText("New slides.")).toBeVisible();
  await expect(slides.getByRole("switch", { name: "Claude Code" })).toHaveCount(
    0
  );
  await expect(
    window.getByRole("region", { name: "Unmanaged Skills" })
  ).toHaveCount(0);
  expect(await readFile(join(skillsFolder, "slides", "SKILL.md"), "utf8")).toBe(
    before
  );
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes", "slides"]);
});

test("removes all managed skills from an enabled Target on request, keeping it enabled", async () => {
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
  const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");

  expect(await removeAllManagedSkills(window, "Claude Code")).toBe(
    "Loadout removed 1 Managed Skill from Claude Code."
  );
  await expect(
    window.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
  expect(await readdir(skillsFolder)).toEqual(["notes"]);
  await openLibrary(window);
  await expandSkillRow(row);
  await expect(
    row.getByRole("switch", { name: "Claude Code" })
  ).not.toBeChecked();
});
