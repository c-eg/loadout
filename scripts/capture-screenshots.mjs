import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { _electron as electron } from "@playwright/test";

const require = createRequire(import.meta.url);
const repoRoot = resolve(import.meta.dirname, "..");
const mainEntry = join(repoRoot, "out", "main", "index.js");

const strippedEnvVars = new Set([
  "ELECTRON_RUN_AS_NODE",
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "GEMINI_CLI_HOME",
  "OPENCODE_CONFIG_DIR",
  "XDG_CONFIG_HOME",
]);

const defaultWidth = 960;
const defaultHeight = 700;

function isolatedEnvironment({ homeDir, width, height, extraEnv }) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !strippedEnvVars.has(key)) {
      env[key] = value;
    }
  }
  return {
    ...env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: join(homeDir, "AppData", "Roaming"),
    LOADOUT_WINDOW_WIDTH: String(width),
    LOADOUT_WINDOW_HEIGHT: String(height),
    ...extraEnv,
  };
}

/**
 * Captures a PNG with animations disabled and webfonts settled.
 */
export async function captureScreenshot(page, outputPath, options = {}) {
  await mkdir(dirname(outputPath), { recursive: true });
  await page.evaluate(() =>
    document.fonts.ready.then(
      () =>
        new Promise((resolveFrame) =>
          requestAnimationFrame(() => requestAnimationFrame(resolveFrame))
        )
    )
  );
  await page.screenshot({
    path: outputPath,
    animations: "disabled",
    ...options,
  });
  return outputPath;
}

/**
 * Launches the built Electron app against a temp sandbox with a fixed initial
 * window size (set before load) and reduced motion enabled.
 */
export async function launchCaptureSession(options = {}) {
  if (!existsSync(mainEntry)) {
    throw new Error(
      `Built app entry not found at ${mainEntry}. Run "pnpm build" before capturing screenshots.`
    );
  }

  // Electron 45 downloads its binary lazily when required.
  require("electron");

  const width = options.width ?? defaultWidth;
  const height = options.height ?? defaultHeight;
  const sandboxDir = await mkdtemp(join(tmpdir(), "loadout-capture-"));
  const homeDir = join(sandboxDir, "home");
  const userDataDir = join(sandboxDir, "user-data");
  await mkdir(homeDir, { recursive: true });

  let app;
  let closed = false;

  const close = async () => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      await app?.close();
    } finally {
      await rm(sandboxDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    }
  };

  try {
    if (options.setupSandbox) {
      await options.setupSandbox({ sandboxDir, homeDir, userDataDir });
    }

    app = await electron.launch({
      args: [
        mainEntry,
        `--user-data-dir=${userDataDir}`,
        "--force-device-scale-factor=1",
      ],
      env: isolatedEnvironment({
        homeDir,
        width,
        height,
        extraEnv: options.env,
      }),
    });

    const page = await app.firstWindow();
    await page.waitForLoadState("load");
    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win || win.isVisible()) {
        return;
      }
      await new Promise((resolveReady) => {
        win.once("show", () => resolveReady());
      });
    });
    await page.emulateMedia({ reducedMotion: "reduce" });

    return {
      app,
      page,
      sandboxDir,
      homeDir,
      userDataDir,
      capture: (outputPath, screenshotOptions) =>
        captureScreenshot(page, outputPath, screenshotOptions),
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
 */
export async function withCaptureSession(options, run) {
  const session = await launchCaptureSession(options);
  try {
    return await run(session);
  } finally {
    await session.close();
  }
}

function parseCliArgs(argv) {
  const parsed = {
    outDir: undefined,
    width: defaultWidth,
    height: defaultHeight,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === "--out" && next) {
      parsed.outDir = resolve(next);
      index += 1;
    } else if (arg === "--width" && next) {
      parsed.width = Number.parseInt(next, 10);
      index += 1;
    } else if (arg === "--height" && next) {
      parsed.height = Number.parseInt(next, 10);
      index += 1;
    }
  }
  return parsed;
}

async function runDefaultCaptureCli() {
  const { outDir, width, height } = parseCliArgs(process.argv.slice(2));
  const targetDir =
    outDir ?? (await mkdtemp(join(tmpdir(), "loadout-screenshots-")));

  const savedPaths = await withCaptureSession(
    {
      width,
      height,
      async setupSandbox({ homeDir }) {
        await mkdir(join(homeDir, ".claude"), { recursive: true });
      },
    },
    async ({ page, capture }) => {
      await page
        .getByRole("heading", { name: "Library", exact: true })
        .waitFor();
      const libraryPath = await capture(join(targetDir, "library.png"));

      await page.getByRole("button", { name: "Targets" }).click();
      await page
        .getByRole("heading", { name: "Targets", exact: true })
        .waitFor();
      const targetsPath = await capture(join(targetDir, "targets.png"));

      return [libraryPath, targetsPath];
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
