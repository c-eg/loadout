import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { _electron as electron } from "@playwright/test";
import {
  openLibrary,
  openSettings,
  openTargets,
  signInWithGitHub,
} from "../e2e/loadout-ui.ts";
import { createFakeGitHubAccount } from "../src/core/testing/fake-github-account.ts";
import { startFakeGitHub } from "../src/core/testing/fake-github.ts";
import { isHeadlessLaunch } from "../src/main/headless-mode.ts";

// One-off capture scripts drive the app with the same helpers as the Electron
// smoke tests.
export * from "../e2e/loadout-ui.ts";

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

// The client ID built into the main process. The fake account only completes
// sign-in for the app that asks for it.
const gitHubClientId = "Iv23ctLqQDE9sSBRx8QL";
const gitHubAccountStates = ["unavailable", "signed-out", "signed-in"];

/**
 * Answers the main process's GitHub requests from the shared fake GitHub
 * account in this process, which serves Sources from `github`, completes
 * device sign-in as @octocat and rejects every other request. Each request URL
 * is recorded in `requests`.
 */
async function startGitHubGateway(github) {
  const account = createFakeGitHubAccount(github, gitHubClientId);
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

/**
 * Sends every main-process `fetch` to the gateway and swaps `safeStorage` for a
 * fixture cipher, so sign-in works with no endpoint overrides (which keep the
 * app anonymous, as ADR-0008 requires) while no request leaves this computer
 * and no saved account touches the real keychain. Nothing in the main process
 * fetches until the user acts, so patching after launch is early enough.
 */
async function routeGitHubThroughGateway(app, gatewayUrl) {
  await app.evaluate(({ safeStorage }, gateway) => {
    const send = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
      const response = await send(gateway, {
        method: "POST",
        redirect: "manual",
        signal: init.signal,
        body: JSON.stringify({
          url: String(input),
          method: init.method,
          headers: Object.fromEntries(new Headers(init.headers)),
          body: init.body == null ? undefined : String(init.body),
          redirect: init.redirect,
        }),
      });
      const failure = response.headers.get("x-fixture-error");
      if (failure !== null) throw new Error(decodeURIComponent(failure));
      return response;
    };
    const prefix = "loadout-screenshot-fixture:";
    const decrypt = (data) => data.toString("utf8").slice(prefix.length);
    Object.assign(safeStorage, {
      isEncryptionAvailable: () => true,
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => "gnome_libsecret",
      encryptString: (text) => Buffer.from(prefix + text),
      encryptStringAsync: async (text) => Buffer.from(prefix + text),
      decryptString: decrypt,
      decryptStringAsync: async (data) => ({
        result: decrypt(data),
        shouldReEncrypt: false,
      }),
    });
  }, gatewayUrl);
}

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
    LOADOUT_HEADLESS: process.env.LOADOUT_HEADLESS ?? "1",
    ...extraEnv,
  };
}

/**
 * Captures a full-page PNG with animations disabled and webfonts settled, so
 * content below the window's fold (such as a long Targets list) is included.
 * `options` are passed to `page.screenshot`; pass `fullPage: false` for a
 * viewport-only capture.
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
    fullPage: true,
    ...options,
  });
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
 * - `"signed-in"`: as `"signed-out"`, then signs in as @octocat through
 *   Settings and returns to the Library.
 * With `"signed-out"` or `"signed-in"`, `session.githubRequests` lists every
 * GitHub URL the app requested.
 */
export async function launchCaptureSession(options = {}) {
  const entry = options.mainEntry ?? mainEntry;
  if (!existsSync(entry)) {
    throw new Error(
      `Built app entry not found at ${entry}. Run "pnpm build" before capturing screenshots.`
    );
  }
  const githubAccount =
    options.githubAccount ?? (options.fakeGitHub ? "unavailable" : undefined);
  if (githubAccount && !gitHubAccountStates.includes(githubAccount)) {
    throw new Error(
      `Unknown githubAccount "${githubAccount}". Use one of: ${gitHubAccountStates.join(", ")}.`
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
      await rm(sandboxDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    }
  };

  try {
    if (githubAccount) {
      github = await startFakeGitHub();
    }
    if (githubAccount === "signed-out" || githubAccount === "signed-in") {
      gateway = await startGitHubGateway(github);
    }
    if (options.setupSandbox) {
      await options.setupSandbox({ sandboxDir, homeDir, userDataDir, github });
    }

    const launchEnv = isolatedEnvironment({
      homeDir,
      width,
      height,
      extraEnv: {
        ...(githubAccount === "unavailable" && {
          LOADOUT_GITHUB_API_URL: github.apiBaseUrl,
          LOADOUT_GITHUB_RAW_URL: github.rawBaseUrl,
        }),
        ...options.env,
      },
    });
    const expectsVisibleWindow = !isHeadlessLaunch({
      isPackaged: false,
      env: launchEnv,
      isPlaywright: true,
    });

    app = await electron.launch({
      executablePath: options.executablePath,
      args: [
        entry,
        `--user-data-dir=${userDataDir}`,
        "--force-device-scale-factor=1",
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
    if (gateway) {
      await routeGitHubThroughGateway(app, gateway.url);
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

/**
 * Builds a git ref (such as "origin/main") in a temporary worktree and passes
 * `{ mainEntry, executablePath }` to `run` for `launchCaptureSession`, so one
 * script can capture before/after screenshots. The worktree sits under a short
 * temp path to stay within Windows path-length limits and is always removed.
 */
export async function withBuiltRef(ref, run) {
  const worktreeDir = await mkdtemp(join(tmpdir(), "loadout-ref-"));
  try {
    execFileSync("git", ["worktree", "add", "--detach", worktreeDir, ref], {
      cwd: repoRoot,
      stdio: "inherit",
    });
    const build = {
      cwd: worktreeDir,
      stdio: "inherit",
      env: { ...process.env, HUSKY: "0" },
    };
    execSync("pnpm install --frozen-lockfile --prefer-offline", build);
    execSync("pnpm build", build);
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
    execFileSync("git", ["worktree", "prune"], { cwd: repoRoot });
  }
}

function parseCliArgs(argv) {
  const parsed = {
    outDir: undefined,
    width: defaultWidth,
    height: defaultHeight,
    githubAccount: undefined,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === "--github-account" && next) {
      parsed.githubAccount = next;
      index += 1;
    } else if (arg === "--out" && next) {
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
  const { outDir, width, height, githubAccount } = parseCliArgs(
    process.argv.slice(2)
  );
  const targetDir =
    outDir ?? (await mkdtemp(join(tmpdir(), "loadout-screenshots-")));

  const savedPaths = await withCaptureSession(
    {
      width,
      height,
      githubAccount,
      async setupSandbox({ homeDir }) {
        await mkdir(join(homeDir, ".claude"), { recursive: true });
      },
    },
    async ({ page, capture }) => {
      await page
        .getByRole("heading", { name: "Library", exact: true })
        .waitFor();
      const saved = [await capture(join(targetDir, "library.png"))];

      await openTargets(page);
      saved.push(await capture(join(targetDir, "targets.png")));

      if (githubAccount) {
        await openSettings(page);
        await page.getByRole("heading", { name: "GitHub" }).waitFor();
        await page.getByText("Checking sign-in…").waitFor({ state: "hidden" });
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
