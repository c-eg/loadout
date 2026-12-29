import { join } from "node:path";
import {
  expect,
  test,
  type ElectronApplication,
  type Page,
} from "@playwright/test";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import { pdfToolsFiles } from "../src/core/testing/skill-fixtures";
import { createElectronSandbox } from "./electron";
import {
  installSkill,
  openUpdates,
  regainFocus,
  setTargetEnabled,
  waitForFontsAndFrame,
} from "./loadout-ui";
import { environmentWithFakeGitHub, seedMixedDrift } from "./profiles";

export async function setPageZoom(
  app: ElectronApplication,
  page: Page,
  zoom: number
) {
  const native = await app.browserWindow(page);
  await native.evaluate(
    (win, factor) => win.webContents.setZoomFactor(factor),
    zoom
  );
}

// Nothing may reach past the window or out of its own row.
export async function expectFits(page: Page, state: string) {
  await waitForFontsAndFrame(page);
  const overflow = await page
    .locator(
      "header, main, dialog, li, section, form, article, footer, .notice, button, label, select"
    )
    .evaluateAll((elements) =>
      elements
        .filter((el) => {
          if (!el.clientWidth || !el.checkVisibility()) {
            return false;
          }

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

export function holdWriteFailure(
  app: ElectronApplication,
  writeChannel: string
) {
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

export async function chooseUpdates(
  page: Page,
  name: "Let me choose" | "Install it"
) {
  await page.getByRole("radio", { name }).check();
  await expect(page.getByRole("radio", { name })).toBeEnabled();
}

// Advance both clocks together, including the engine's eligibility check.
export async function finishCooldown(app: ElectronApplication) {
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

// A home folder, profile and fake GitHub of their own for each test in a file,
// and ways to launch Loadout with them.
export function useElectronFixture() {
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

  return {
    get sandbox() {
      return sandbox;
    },
    get homeDir() {
      return homeDir;
    },
    get userDataDir() {
      return userDataDir;
    },
    get github() {
      return github;
    },
    isolatedEnvironment,
    launchLoadout,
    launchNarrowWindowWithSkillSource,
    openWithMixedDrift,
  };
}
