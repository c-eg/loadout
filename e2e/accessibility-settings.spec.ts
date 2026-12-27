import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import { removePath } from "../src/core/testing/folder-files";
import { pdfToolsFiles } from "../src/core/testing/skill-fixtures";
import {
  loadoutBridgeChannels,
  type GitHubCliSetup,
} from "../src/shared/loadout-bridge";
import { findSkills, openSettings, showScreen } from "./loadout-ui";
import { expectTheme, scan } from "./axe";

// Without a GitHub CLI it can use, Loadout would look for one that is really on
// this computer.
function answerConnect(app: ElectronApplication, setup: GitHubCliSetup) {
  return app.evaluate(
    ({ BrowserWindow }, { channel, value }) => {
      const ipc = BrowserWindow.getAllWindows()[0]!.webContents.ipc;
      ipc.removeHandler(channel);
      ipc.handle(channel, () => ({ ok: true, value }));
    },
    { channel: loadoutBridgeChannels.connectGitHub, value: setup }
  );
}

for (const theme of ["light", "dark"] as const) {
  test(`axe (${theme}): update preferences and recovery from a failed save`, async () => {
    await withCaptureSession(
      {
        theme,
        width: 640,
        height: 480,
        zoom: 200,
        githubConnection: "disconnected",
      },
      async ({ page, userDataDir }) => {
        await openSettings(page);
        await expectTheme(page, theme);
        const frequency = page.getByRole("combobox", {
          name: "Check for new versions",
        });
        await expect(frequency).toHaveValue("daily");
        await scan(page, "Settings at 200%");

        // Block the first write after loading the default preferences.
        const blocked = join(userDataDir, "update-settings.json");
        await mkdir(blocked);
        await frequency.press("ArrowDown");
        const error = page.getByRole("alert");
        await expect(error).toContainText("Couldn't save update settings", {
          timeout: 10_000,
        });
        await expect(frequency).toBeFocused();
        await expect(frequency).toBeInViewport({ ratio: 1 });
        await expect(error).toBeInViewport();
        await expect(frequency).toHaveValue("daily");
        await scan(page, "Update preferences that failed to save");

        await removePath(blocked);
        await frequency.press("End");
        await expect(frequency).toHaveValue("manual");
        await expect(error).toBeHidden();
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("radio", { name: "Let me choose" })
        ).toBeFocused();
        await page.keyboard.press("ArrowRight");
        const install = page.getByRole("radio", { name: "Install it" });
        await expect(install).toBeChecked();
        await expect(install).toBeFocused();
        await scan(page, "Update preferences saved");
      }
    );
  });

  test(`axe (${theme}): failed zoom change in Settings`, async () => {
    await withCaptureSession(
      {
        theme,
        githubConnection: "disconnected",
        width: 640,
        height: 480,
        zoom: 250,
      },
      async ({ app, page }) => {
        await openSettings(page);
        await app.evaluate(({ BrowserWindow }, channel) => {
          const ipc = BrowserWindow.getAllWindows()[0]!.webContents.ipc;
          ipc.removeHandler(channel);
          ipc.handle(channel, () => ({
            ok: false,
            message: "Window unavailable.",
          }));
        }, loadoutBridgeChannels.changeZoom);
        const zoomIn = page.getByRole("button", { name: "Zoom in" });
        await zoomIn.press("Enter");
        const alert = page.getByRole("alert");
        await expect(alert).toContainText("Couldn't change zoom");
        await expect(alert).toBeInViewport({ ratio: 1 });
        await expect(zoomIn).toBeFocused();
        await expect(zoomIn).toBeInViewport({ ratio: 1 });
        await scan(page, "Failed zoom change");
      }
    );
  });

  test(`axe (${theme}): Settings and connecting to GitHub CLI`, async () => {
    await withCaptureSession(
      { theme, githubConnection: "disconnected" },
      async ({ page, gh, github }) => {
        await openSettings(page);
        await expectTheme(page, theme);
        await expect(page.getByRole("radio", { name: theme })).toBeChecked();
        const panel = page.getByRole("region", { name: "GitHub" });
        const connect = panel.getByRole("button", {
          name: "Connect GitHub CLI",
        });
        await expect(connect).toBeVisible();
        if (process.platform === "win32") {
          for (const name of [
            "Start Loadout with Windows",
            "Minimise to tray",
            "Close to tray",
          ])
            await expect(page.getByRole("switch", { name })).toBeVisible();
        }
        await scan(page, "Settings, not connected");

        await gh!.set({ tokens: {}, waiting: true });
        await connect.press("Enter");
        await expect(
          panel.getByRole("button", { name: "Connecting…" })
        ).toBeFocused();
        await scan(page, "Connecting to GitHub CLI");
        await gh!.set({ waiting: false });
        await expect(panel).toContainText("isn’t signed in to github.com");
        const again = panel.getByRole("button", { name: "Try again" });
        await expect(again).toBeFocused();
        await scan(page, "GitHub CLI is signed out");

        await gh!.set({ failure: "keychain is locked" });
        await again.press("Enter");
        await expect(panel.getByRole("alert")).toContainText(
          "couldn't get a token"
        );
        await scan(page, "GitHub CLI failed");

        await gh!.set({
          failure: undefined,
          tokens: { octocat: "gho_fixture" },
        });
        await again.press("Enter");
        await expect(panel).toContainText(
          "Connected to GitHub CLI as @octocat"
        );
        const disconnect = panel.getByRole("button", { name: "Disconnect" });
        await expect(disconnect).toBeFocused();
        await scan(page, "Settings, connected");

        github!.rejectToken("gho_fixture");
        await page.evaluate(() =>
          window.loadout.previewSource("acme/tools").catch(() => {})
        );
        await expect(panel).toContainText("@octocat needs attention");
        await scan(page, "A connection that needs attention");
        await gh!.set({ waiting: true });
        await panel.getByRole("button", { name: "Retry" }).press("Enter");
        const retrying = panel.getByRole("button", { name: "Retrying…" });
        await expect(retrying).toBeFocused();
        await scan(page, "Retrying a connection");
        await gh!.set({ waiting: false });
        await expect(retrying).toHaveCount(0);
        await disconnect.press("Enter");
        await expect(connect).toBeFocused();
      }
    );
  });

  test(`axe (${theme}): setting up GitHub CLI from the start`, async () => {
    await withCaptureSession(
      { theme, githubConnection: "disconnected" },
      async ({ app, page }) => {
        await answerConnect(app, { kind: "missing" });
        await openSettings(page);
        await expectTheme(page, theme);
        await page.getByRole("button", { name: "Connect GitHub CLI" }).click();
        await expect(
          page.getByText("Loadout can’t find GitHub CLI", { exact: true })
        ).toBeVisible();
        // The real clipboard belongs to whoever runs this.
        const copied = await app.evaluateHandle(({ clipboard }) => {
          const texts: string[] = [];
          clipboard.writeText = async (text) => {
            texts.push(text);
          };
          return texts;
        });
        await page.getByRole("button", { name: "Copy command" }).click();
        await expect(page.getByText("Command copied.").last()).toBeVisible();
        expect(await copied.jsonValue()).toEqual([
          "gh auth login --hostname github.com",
        ]);
        await scan(page, "How to set up GitHub CLI");
        await answerConnect(app, { kind: "outdated", version: "2.39.2" });
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(
          page.getByText("GitHub CLI 2.39.2 is too old", { exact: true })
        ).toBeVisible();
        await scan(page, "GitHub CLI is too old");
      }
    );
  });

  test(`axe (${theme}): private repositories, and single sign-on`, async () => {
    await withCaptureSession(
      { theme, githubConnection: "disconnected" },
      async ({ page, github }) => {
        github!.publish("acme/tools", { files: pdfToolsFiles, private: true });
        await findSkills(page, "acme/tools");
        const input = page.getByRole("textbox", { name: "GitHub repository" });
        await expect(input).toHaveAccessibleDescription(
          /can’t see acme\/tools.*connect GitHub CLI.*check the spelling/
        );
        await expect(input).toBeFocused();
        await expectTheme(page, theme);
        await scan(page, "A repository that may be private");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        const setUp = page.getByRole("button", { name: "Set up in Settings" });
        await expect(setUp).toBeFocused();
        await page.keyboard.press("Enter");
        const heading = page.getByRole("heading", { name: "GitHub" });
        await expect(heading).toBeFocused();
        await expect(heading).toBeInViewport({ ratio: 1 });
        await scan(page, "Settings, opened at GitHub");

        github!.requireSso(
          "acme",
          "required; url=https://github.com/orgs/acme/sso"
        );
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await expect(
          page.getByText("Connected to GitHub CLI as @octocat", { exact: true })
        ).toBeVisible();
        await showScreen(page, "Library");
        await expect(page.getByRole("alert")).toContainText(
          "acme uses SAML single sign-on."
        );
        await expect(
          page.getByRole("link", { name: "Authorize GitHub CLI" })
        ).toBeVisible();
        await scan(page, "A repository behind single sign-on");

        github!.authorizeSso("acme");
        await input.press("Enter");
        await expect(
          page.getByRole("checkbox", { name: "pdf-tools" })
        ).toBeVisible();
        await scan(page, "A private repository");
        expect(
          github!.apiRequests.filter((path) => path === "/repos/acme/tools")
        ).toHaveLength(3);
      }
    );
  });
}
