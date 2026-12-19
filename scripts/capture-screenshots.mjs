import { buildWorktree, runGit, runHidden } from "./hidden-process.ts";
import { captureOptions, parseCliArgs, usage } from "./capture-options.ts";
import { createTempFolder } from "./capture-temp-root.ts";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { _electron as electron } from "@playwright/test";
import { isolatedElectronEnvironment } from "../e2e/isolated-environment.ts";
import {
  assertFullTargetPaths,
  capturePagePng,
  openLibrary,
  openSettings,
  openTargets,
  signInWithGitHub,
  waitForFontsAndFrame,
} from "../e2e/loadout-ui.ts";
import { gitHubAppClientId } from "../src/core/sources/github-app.ts";
import { createFakeGitHubAccount } from "../src/core/testing/fake-github-account.ts";
import { startFakeGitHub } from "../src/core/testing/fake-github.ts";
import { isHeadlessLaunch } from "../src/main/headless-mode.ts";

// One-off capture scripts drive the app with the same helpers as the Electron
// smoke tests.
export * from "../e2e/loadout-ui.ts";

const require = createRequire(import.meta.url);
const repoRoot = resolve(import.meta.dirname, "..");
const mainEntry = join(repoRoot, "out", "main", "index.js");

const gitHubAccountFixture = join(
  repoRoot,
  "scripts",
  "github-account-fixture.cjs"
);
const nativeWindowFixture = join(
  repoRoot,
  "scripts",
  "native-window-fixture.cjs"
);
const printWindowScript = join(repoRoot, "scripts", "print-window.ps1");

/**
 * Answers the main process's GitHub requests from the shared fake GitHub
 * account in this process, which serves Sources from `github`, completes
 * device sign-in as @octocat and rejects every other request. Each request URL
 * is recorded in `requests`.
 */
async function startGitHubGateway(github, isDeviceApproved) {
  const account = createFakeGitHubAccount(
    github,
    gitHubAppClientId,
    isDeviceApproved
  );
  account.device.interval = 1;
  const requests = [];
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const { url, ...init } = JSON.parse(Buffer.concat(chunks).toString());
      requests.push(url);
      const response = await account.request(url, init);
      const headers = [...response.headers].filter(
        ([name]) =>
          !["content-encoding", "content-length", "transfer-encoding"].includes(
            name
          )
      );
      const body = Buffer.from(await response.arrayBuffer());
      outgoing.writeHead(response.status, Object.fromEntries(headers));
      outgoing.end(body);
    } catch (error) {
      outgoing.writeHead(502, {
        "x-fixture-error": encodeURIComponent(error.message),
      });
      outgoing.end();
    }
  });
  await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    requests,
    close: () => new Promise((closed) => server.close(closed)),
  };
}

function isolatedEnvironment({ homeDir, width, height, extraEnv }) {
  return {
    ...isolatedElectronEnvironment(homeDir),
    LOADOUT_WINDOW_WIDTH: String(width),
    LOADOUT_WINDOW_HEIGHT: String(height),
    ...extraEnv,
  };
}

/**
 * Captures a full-page PNG with animations disabled and webfonts settled, so
 * content below the window's fold (such as a long Targets list) is included.
 * Pass `fullPage: false` for the viewport. Extra viewport options use
 * Playwright's CSS pixel bounds, which can crop the image when zoomed in.
 */
export async function captureScreenshot(page, outputPath, options = {}) {
  await mkdir(dirname(outputPath), { recursive: true });
  const { fullPage = true, ...viewportOptions } = options;
  if (Object.keys(viewportOptions).length === 0) {
    await writeFile(outputPath, await capturePagePng(page, { fullPage }));
  } else {
    if (fullPage) {
      throw new Error("Playwright screenshot options require fullPage: false.");
    }
    await waitForFontsAndFrame(page);
    await page.screenshot({
      path: outputPath,
      animations: "disabled",
      ...viewportOptions,
    });
  }
  return outputPath;
}

/**
 * Captures the window's visible area as Windows draws it, including the
 * minimize, maximize and close buttons that `page.screenshot` leaves out, in
 * their idle state. Needs a session launched with `nativeWindow: true`.
 */
export async function captureNativeWindow(app, page, outputPath) {
  await mkdir(dirname(outputPath), { recursive: true });
  await waitForFontsAndFrame(page);
  const window = await app.browserWindow(page);
  const handle = await window.evaluate((win) =>
    win.getNativeWindowHandle().readBigUInt64LE().toString()
  );
  await runHidden(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      printWindowScript,
      "-Handle",
      handle,
      "-Path",
      resolve(outputPath),
    ],
    // PrintWindow waits on the window, so a hung app mustn't stall teardown.
    30_000
  );
  return outputPath;
}

/**
 * Launches the built Electron app against a temp sandbox with a fixed initial
 * window size (set before load) and reduced motion enabled. Pass `mainEntry`
 * and `executablePath` (from `withBuiltRef`) to launch another build, and
 * `fakeGitHub: true` to point the app at a local fake GitHub exposed as
 * `session.github` for seeding state through the UI.
 *
 * `githubAccount` picks a deterministic GitHub account state, backed by the
 * local fake GitHub, without real accounts or requests leaving this computer:
 * - `"unavailable"` (the default with `fakeGitHub: true`): endpoint overrides
 *   keep the development build anonymous, so sign-in isn't configured.
 * - `"signed-out"`: sign-in is available through a fake GitHub account.
 *   Supply `isDeviceApproved` to keep polls pending until it returns true.
 * - `"signed-in"`: as `"signed-out"`, then signs in as @octocat through
 *   Settings and returns to the Library.
 * With `"signed-out"` or `"signed-in"`, scripts/github-account-fixture.cjs is
 * preloaded into the main process, so builds from `withBuiltRef` are covered
 * too, and `session.githubRequests` lists every GitHub URL the app requested.
 * `LOADOUT_GITHUB_*` endpoint variables from the environment or `options.env`
 * are always replaced by the fixture's.
 *
 * `nativeWindow: true` (Windows only) shows a real window instead of rendering
 * offscreen, for `session.captureNativeWindow`. It preloads
 * scripts/native-window-fixture.cjs, which shows the window without activating
 * it, off every display and off the taskbar. `scaleFactor` (default 1) forces
 * the display scale, such as 1.5 for 150%.
 *
 * `tempRoot` holds the session's sample home and profile in place of the OS
 * temp folder, so a short root such as `C:\lt` shows Skills Folder paths in
 * full. Closing removes the session's folder and any part of `tempRoot` it
 * created, leaving existing folders. Check paths with `assertFullTargetPaths`.
 */
export async function launchCaptureSession(options = {}) {
  const entry = options.mainEntry ?? mainEntry;
  if (!existsSync(entry)) {
    throw new Error(
      `Built app entry not found at ${entry}. Run "pnpm build" before capturing screenshots.`
    );
  }
  if (options.nativeWindow && process.platform !== "win32") {
    throw new Error("Native window capture is only available on Windows.");
  }
  const { width, height, scaleFactor, zoom, theme, githubAccount } =
    captureOptions(options);

  // Electron 45 downloads its binary lazily when required.
  require("electron");

  // A chosen root already identifies the session, so a short prefix leaves
  // more of each path visible.
  const sandbox = await createTempFolder(
    options.tempRoot === undefined ? "loadout-capture-" : "s-",
    options.tempRoot
  );
  const sandboxDir = sandbox.path;
  const homeDir = join(sandboxDir, "home");
  const userDataDir = join(sandboxDir, "Loadout Development");
  await mkdir(homeDir, { recursive: true });

  let app;
  let github;
  let gateway;
  let closed = false;

  const close = async () => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      await app?.close();
    } finally {
      await gateway?.close();
      await github?.close();
      await sandbox.remove();
    }
  };

  try {
    if (githubAccount) {
      github = await startFakeGitHub();
    }
    if (githubAccount === "signed-out" || githubAccount === "signed-in") {
      gateway = await startGitHubGateway(github, options.isDeviceApproved);
    }
    if (options.setupSandbox) {
      await options.setupSandbox({ sandboxDir, homeDir, userDataDir, github });
    }

    const launchEnv = isolatedEnvironment({
      homeDir,
      width,
      height,
      extraEnv: options.env,
    });
    // Fixture endpoints win over inherited and caller environment variables.
    delete launchEnv.LOADOUT_GITHUB_API_URL;
    delete launchEnv.LOADOUT_GITHUB_RAW_URL;
    delete launchEnv.LOADOUT_SCREENSHOT_GITHUB_GATEWAY;
    if (githubAccount === "unavailable") {
      launchEnv.LOADOUT_GITHUB_API_URL = github.apiBaseUrl;
      launchEnv.LOADOUT_GITHUB_RAW_URL = github.rawBaseUrl;
    }
    if (gateway) {
      launchEnv.LOADOUT_SCREENSHOT_GITHUB_GATEWAY = gateway.url;
    }
    // Offscreen rendering never reaches the native window, so show a real one
    // that the fixture keeps out of the user's way.
    if (options.nativeWindow) {
      launchEnv.LOADOUT_HEADLESS = "0";
    }
    const expectsVisibleWindow = !isHeadlessLaunch({
      isPackaged: false,
      env: launchEnv,
      isPlaywright: true,
    });

    app = await electron.launch({
      executablePath: options.executablePath,
      colorScheme: null,
      args: [
        "-r",
        join(import.meta.dirname, "capture-profile.cjs"),
        ...(gateway ? ["-r", gitHubAccountFixture] : []),
        ...(options.nativeWindow ? ["-r", nativeWindowFixture] : []),
        entry,
        `--user-data-dir=${userDataDir}`,
        `--force-device-scale-factor=${scaleFactor}`,
      ],
      env: launchEnv,
    });

    const page = await app.firstWindow();
    await page.waitForLoadState("load");
    if (expectsVisibleWindow) {
      await app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win || win.isVisible()) {
          return;
        }
        await new Promise((resolveReady) => {
          win.once("show", () => resolveReady());
        });
      });
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    if (
      gateway &&
      !(await app.evaluate(
        () => globalThis.loadoutScreenshotGitHubFixture === true
      ))
    ) {
      throw new Error(
        "The GitHub account fixture didn't load, so GitHub requests could leave this computer."
      );
    }
    if (theme) {
      // The native theme can still roll back until the preference is saved.
      await page.evaluate(
        (choice) => window.loadout.setAppearance(choice),
        theme
      );
    }
    // Reload to remount Settings with the saved choice and refit native controls.
    if (zoom !== undefined) {
      const win = await app.browserWindow(page);
      await win.evaluate(
        (window, percent) => window.webContents.setZoomFactor(percent / 100),
        zoom
      );
      await page.reload();
      const actual = await win.evaluate(
        (window) => window.webContents.getZoomFactor() * 100
      );
      if (Math.abs(actual - zoom) > 0.01) {
        throw new Error(`Requested ${zoom}% zoom, got ${actual}%.`);
      }
    } else if (theme) {
      await page.reload();
    }
    if (githubAccount === "signed-in") {
      await signInWithGitHub(page);
      await openLibrary(page);
    }

    return {
      app,
      page,
      sandboxDir,
      homeDir,
      userDataDir,
      github,
      githubRequests: gateway?.requests,
      capture: (outputPath, screenshotOptions) =>
        captureScreenshot(page, outputPath, screenshotOptions),
      captureNativeWindow: (outputPath) =>
        captureNativeWindow(app, page, outputPath),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * Runs a capture callback inside a managed temp sandbox and always tears down
 * the Electron process and temp files.
 * @template T
 * @param {Parameters<typeof launchCaptureSession>[0]} options
 * @param {(session: Awaited<ReturnType<typeof launchCaptureSession>>) => Promise<T>} run
 * @returns {Promise<T>}
 */
export async function withCaptureSession(options, run) {
  const session = await launchCaptureSession(options);
  try {
    return await run(session);
  } finally {
    await session.close();
  }
}

/**
 * Builds a git ref (such as "origin/main") in a temporary worktree and passes
 * `{ mainEntry, executablePath }` to `run` for `launchCaptureSession`, so one
 * script can capture before/after screenshots. The worktree sits under a short
 * temp path to stay within Windows path-length limits and is always removed.
 */
export async function withBuiltRef(ref, run) {
  const worktreeDir = await mkdtemp(join(tmpdir(), "loadout-ref-"));
  try {
    runGit(["worktree", "add", "--detach", worktreeDir, ref], repoRoot);
    buildWorktree(worktreeDir);
    return await run({
      mainEntry: join(worktreeDir, "out", "main", "index.js"),
      executablePath: require("electron"),
    });
  } finally {
    await rm(worktreeDir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
    runGit(["worktree", "prune"], repoRoot);
  }
}

async function runDefaultCaptureCli() {
  const { help, outDir, ...options } = parseCliArgs(process.argv.slice(2));
  if (help) {
    console.log(usage);
    return;
  }
  const { githubAccount, nativeWindow, fullTargetPaths } = options;
  const targetDir =
    outDir ?? (await mkdtemp(join(tmpdir(), "loadout-screenshots-")));

  const savedPaths = await withCaptureSession(
    {
      ...options,
      async setupSandbox({ homeDir }) {
        await mkdir(join(homeDir, ".claude"), { recursive: true });
      },
    },
    async (session) => {
      const { page } = session;
      const capture = nativeWindow
        ? session.captureNativeWindow
        : session.capture;
      await openLibrary(page);
      const saved = [await capture(join(targetDir, "library.png"))];

      await openTargets(page);
      if (fullTargetPaths) {
        await assertFullTargetPaths(page);
      }
      saved.push(await capture(join(targetDir, "targets.png")));

      if (githubAccount) {
        await openSettings(page);
        saved.push(
          await capture(join(targetDir, `settings-${githubAccount}.png`))
        );
      }
      return saved;
    }
  );

  for (const filePath of savedPaths) {
    console.log(filePath);
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  await runDefaultCaptureCli();
}
