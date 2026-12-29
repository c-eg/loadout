import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test as base } from "@playwright/test";
import { createTempFolder } from "../scripts/capture-temp-root";
import { createCoreEngine, configureGitHub } from "../src/core";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import {
  installSkillsForRenderer,
  loadoutBridgeChannels,
  previewSourceForRenderer,
  type LoadoutOperations,
} from "../src/shared/loadout-bridge";
import { openLibrary } from "./loadout-ui";
import { desktopPlatform } from "../src/shared/window-chrome";

// Use the built UI and an isolated Core Engine. Native events, zoom and
// progress callbacks are exercised by the Electron tests.
export const test = base.extend<{ github: FakeGitHub }>({
  // Playwright requires destructuring even for a fixture with no dependencies.
  // oxlint-disable-next-line no-empty-pattern
  github: async ({}, use) => {
    const github = await startFakeGitHub();

    try {
      await use(github);
    } finally {
      await github.close();
    }
  },
  page: async ({ page, github }, use) => {
    const temp = await createTempFolder("loadout-renderer-");

    try {
      const homeDir = join(temp.path, "home");
      await mkdir(homeDir);
      const engine = createCoreEngine({
        dataDir: join(temp.path, "data"),
        host: { platform: process.platform, homeDir, env: {} },
        openGitHub: configureGitHub(github),
        fileManager: { async openFolder() {} },
        async openExternal() {},
      });
      const methods: LoadoutOperations = {
        ...engine,
        previewSource: previewSourceForRenderer(engine),
        installSkills: installSkillsForRenderer(engine),
        changeZoom: nativeOnly,
        copyGitHubLoginCommand: nativeOnly,
      };
      const names = Object.keys(loadoutBridgeChannels) as Array<
        keyof LoadoutOperations
      >;

      for (const name of names) {
        await page.exposeFunction("loadout_" + name, methods[name]);
      }

      await page.addInitScript(
        ({ keys, platform }) => {
          const operations = Object.fromEntries(
            keys.map((name) => [name, Reflect.get(window, "loadout_" + name)])
          ) as LoadoutOperations;
          window.loadout = {
            ...operations,
            platform,
            getZoomFactor: () => 1,
            onCheckFinished: () => () => {},
            onGitHubStatusChange: () => () => {},
            onNavigate: () => () => {},
            installSkills: (requests) => operations.installSkills(requests),
            updateSkills: (requests) => operations.updateSkills(requests),
          };
        },
        { keys: names, platform: desktopPlatform(process.platform) }
      );
      // Serve only the build output, without a listening server.
      await page.route("**/*", (route) => {
        const { origin, pathname } = new URL(route.request().url());

        if (
          origin !== "http://loadout.test" ||
          !/^\/(index\.html|assets\/[\w.-]+)$/.test(pathname)
        ) {
          return route.abort();
        }

        return route.fulfill({ path: join("out/renderer", pathname) });
      });
      await page.goto("http://loadout.test/index.html");
      await openLibrary(page);
      await use(page);
    } finally {
      await temp.remove();
    }
  },
});

async function nativeOnly(): Promise<never> {
  throw new Error("Test native interactions in Electron.");
}
