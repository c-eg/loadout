import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import { removePath } from "../src/core/testing/folder-files";
import { pdfToolsFiles } from "../src/core/testing/skill-fixtures";
import { loadoutBridgeChannels } from "../src/shared/loadout-bridge";
import { findSkills, openSettings } from "./loadout-ui";
import { expectTheme, scan } from "./axe";

for (const theme of ["light", "dark"] as const) {
  test(`axe (${theme}): update preferences and recovery from a failed save`, async () => {
    await withCaptureSession(
      {
        theme,
        width: 640,
        height: 480,
        zoom: 200,
        githubAccount: "signed-out",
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
        githubAccount: "signed-out",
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

  test(`axe (${theme}): Settings and GitHub sign-in`, async () => {
    let approved = false;
    await withCaptureSession(
      { theme, githubAccount: "signed-out", isDeviceApproved: () => approved },
      async ({ page, githubRequests }) => {
        await openSettings(page);
        await expectTheme(page, theme);
        await expect(page.getByRole("radio", { name: theme })).toBeChecked();
        const signIn = page.getByRole("button", {
          name: "Sign in with GitHub",
        });
        await expect(signIn).toBeVisible();
        if (process.platform === "win32") {
          for (const name of [
            "Start Loadout with Windows",
            "Minimise to tray",
            "Close to tray",
          ])
            await expect(page.getByRole("switch", { name })).toBeVisible();
        }
        await scan(page, "Settings, signed out");
        await signIn.press("Enter");
        await expect
          .poll(() => githubRequests)
          .toContain("https://github.com/login/oauth/access_token");
        const dialog = page.getByRole("dialog", { name: "Sign in to GitHub" });
        await expect(dialog.and(page.locator("dialog:modal"))).toBeVisible();
        await expect(dialog).toContainText("WDJB-MJHT");
        await expect(
          dialog.getByRole("button", { name: "Copy code and open GitHub" })
        ).toBeFocused();
        await scan(page, "A one-time code");
        approved = true;
        await expect(dialog).toHaveCount(0);
        await expect(page.getByText("Signed in as @octocat")).toBeVisible();
        await scan(page, "Settings, signed in");
      }
    );
  });

  test(`axe (${theme}): signing in for a repository Loadout can't see`, async () => {
    let approved = false;
    await withCaptureSession(
      { theme, githubAccount: "signed-out", isDeviceApproved: () => approved },
      async ({ page, github, githubRequests }) => {
        github!.publish("acme/tools", { files: pdfToolsFiles, private: true });
        await findSkills(page, "acme/tools");
        const input = page.getByRole("textbox", { name: "GitHub repository" });
        await expect(input).toHaveAccessibleDescription(
          /can’t see acme\/tools.*sign in to GitHub.*check the spelling/
        );
        await expect(input).toBeFocused();
        await expectTheme(page, theme);
        await scan(page, "A repository that may be private");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        const signIn = page.getByRole("button", { name: "Sign in to GitHub" });
        await expect(signIn).toBeFocused();
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog", { name: "Sign in to GitHub" });
        await expect(dialog).toContainText("WDJB-MJHT");
        await scan(page, "Signing in over Add Skills");
        approved = true;
        await expect(
          page.getByRole("checkbox", { name: "pdf-tools" })
        ).toBeVisible();
        await expect(dialog).toHaveCount(0);
        await expect(input).toBeFocused();
        await scan(page, "A private repository after signing in");
        expect(
          githubRequests!.filter((url) => url.endsWith("/repos/acme/tools"))
        ).toHaveLength(2);
      }
    );
  });
}
