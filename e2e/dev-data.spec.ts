import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import {
  _electron as electron,
  expect,
  test,
  type Page,
} from "@playwright/test";
import { devTools } from "../scripts/dev-data/repositories";
import { openSampleData } from "../scripts/dev-fixture";
import {
  chooseFilter,
  regainFocus,
  showScreen,
  connectGitHubCli,
  findSkills,
  openLibrary,
  openSettings,
  openSkill,
  openTool,
  openUpdates,
} from "./loadout-ui";

// As `pnpm dev` opens it, with the built app.
async function withTestData(
  state: string,
  use: (page: Page, folder: string) => Promise<void>
) {
  const { env, close } = await openSampleData(state);

  try {
    const app = await electron.launch({
      executablePath: createRequire(import.meta.url)("electron") as string,
      args: [env.ELECTRON_ENTRY!],
      env: { ...env, LOADOUT_HEADLESS: "1" },
    });

    try {
      const page = await app.firstWindow();
      expect(
        await app.evaluate(() =>
          Reflect.get(globalThis, "loadoutGitHubFixture")
        )
      ).toBe(true);
      expect(
        await app.evaluate(({ app: desktop, shell }) => {
          const guards = Reflect.get(globalThis, "loadoutSandboxGuards");

          return (
            guards?.startup === desktop.setLoginItemSettings &&
            guards?.external === shell.openExternal
          );
        })
      ).toBe(true);
      page.setDefaultTimeout(10_000);
      await use(page, env.LOADOUT_DEV_DATA!);
    } finally {
      await app.close();
    }
  } finally {
    await close();
  }
}

test("has something to decide on every page of the Library", async () => {
  await withTestData("everything", async (page) => {
    await openLibrary(page);

    for (const text of [
      "Modified in Claude Code",
      "Not checked in GitHub Copilot",
    ]) {
      await expect(page.getByText(text).first()).toBeVisible();
    }

    await expect(
      page.getByRole("region", { name: "Added outside Loadout" })
    ).toBeVisible();

    await chooseFilter(page, "Modified 3");
    await expect(page.getByText("onboarding", { exact: true })).toBeVisible();
    await chooseFilter(page, /^Added outside Loadout/);
    await expect(page.getByText("team-voice", { exact: true })).toBeVisible();
    await chooseFilter(page, /^All /);
    await openTool(page, "Cursor");
    await page.getByRole("radio", { name: /^Every Skill/ }).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page.getByRole("region", {
        name: /^Cursor already had its own version of 3 Skills/,
      })
    ).toBeVisible();

    const modified = await openSkill(page, "code-review");
    await expect(
      modified.getByRole("button", { name: "Update…" })
    ).toBeVisible();
    await expect(
      modified.getByRole("button", { name: /^Resolve…/ })
    ).toBeVisible();

    await openUpdates(page);
    await expect(
      page.getByRole("region", { name: "Couldn’t check" })
    ).toContainText("query-review");
    await expect(
      page.getByRole("button", { name: "Update retrospective" })
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Update all…" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("style-guide");
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(
      page.getByRole("button", { name: "Update retrospective" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Update api-contracts" }).click();
    await expect(
      page.getByRole("progressbar", { name: "Updating api-contracts" })
    ).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: "Updated api-contracts." })
    ).toBeVisible({ timeout: 15000 });
  });
});

async function retryInstall(page: Page) {
  const add = page.getByRole("button", { name: "Add 1 Skill" });
  await findSkills(page, "acme/flaky");
  await page.getByRole("checkbox", { name: "recipe-scaler" }).check();
  await add.click();
  await page.getByRole("button", { name: "Try again: recipe-scaler" }).click();
  await add.click();
  await expect(page.getByText("Added recipe-scaler")).toBeVisible();
}

test("has a repository for everything that happens in Add Skills", async () => {
  await withTestData("everything", async (page) => {
    const main = page.getByRole("main");
    const add = page.getByRole("button", { name: /^Add \d+ Skills?$/ });

    await findSkills(page, "acme/examples");
    await page
      .getByRole("button", { name: "6 files in budget-tracker" })
      .click();
    const files = page.getByRole("list", { name: "Files" });
    await expect(files.getByText("Script", { exact: true })).toHaveCount(2);
    await expect(files.getByText("transactions.py")).toBeVisible();
    await page.getByRole("checkbox", { name: "Select all new Skills" }).check();
    await page.getByRole("checkbox", { name: "Select all AI tools" }).check();
    await expect(main.getByText("4 folders already exist.")).toBeVisible();
    await expect(main.getByText(/Loadout will skip it there/)).toBeVisible();

    await findSkills(page, "acme/choices");
    await page.getByRole("checkbox", { name: "summary" }).check();

    for (const text of [
      "2 folders use this name. Choose one.",
      "1 Skill you can’t add",
      "1 folder Loadout can’t use",
    ]) {
      await expect(main.getByText(text)).toBeVisible();
    }

    await findSkills(page, "acme/empty");
    await expect(main.getByRole("alert")).toContainText("no SKILL.md file");
    await findSkills(page, "acme/unusable");
    await expect(main.getByText("No Skills found")).toBeVisible();
    await findSkills(page, devTools);
    await expect(main.getByText("No new Skills")).toBeVisible();
    await findSkills(page, "acme/huge");
    await expect(main.getByRole("alert")).toContainText("too many files");
    await findSkills(page, "acme/offline");
    await expect(main.getByRole("alert")).toContainText("couldn't be reached");

    await retryInstall(page);

    await findSkills(page, "acme/slow");
    await page.getByRole("checkbox", { name: "Select all new Skills" }).check();
    await add.click();
    await expect(page.getByRole("progressbar").first()).toBeVisible();
    await expect(page.getByText("Added 3 Skills")).toBeVisible({
      timeout: 60_000,
    });

    await findSkills(page, "acme/limited");
    await expect(main.getByRole("alert")).toContainText("limit");
    await openUpdates(page);
    await expect(main.getByText(/GitHub limits how often/)).toBeVisible();
  });
});

test("connects the fake GitHub CLI for a private repository", async () => {
  await withTestData("everything", async (page) => {
    await findSkills(page, "acme/private");
    await page.getByRole("button", { name: "Set up in Settings" }).click();
    await connectGitHubCli(page);
    await showScreen(page, "Library");
    await expect(
      page.getByRole("checkbox", { name: "salary-bands" })
    ).toBeVisible();
    await retryInstall(page);
  });
});

test("opens each other state", async () => {
  await withTestData("first-launch", async (page) => {
    await expect(
      page.getByText("Which AI tools should Loadout manage?")
    ).toBeVisible();
    await expect(page.getByText("All 6 tools")).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(
      page.getByRole("textbox", { name: "Where are your first Skills?" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
    await expect(
      page.getByRole("heading", { name: "Your Library is empty" })
    ).toBeVisible();
  });
  await withTestData("no-tools", async (page) => {
    await expect(page.getByText(/didn’t find any AI tools/)).toBeVisible();
  });
  await withTestData("paused-tools", async (page) => {
    await openUpdates(page);
    await expect(page.getByText("Everything is up to date")).toBeVisible();
    await openSettings(page);
    await expect(
      page.getByText(/^Claude Code and OpenCode both use/)
    ).toBeVisible();
  });
  await withTestData("damaged", async (page, folder) => {
    await expect(page.getByRole("alert")).toContainText(
      "library.json is damaged"
    );
    await expect(
      page.getByRole("button", { name: "Open folder" })
    ).toBeVisible();
    const file = join(folder, "Loadout Development", "library.json");
    await copyFile(file + ".backup", file);
    await regainFocus(page);
    await expect(page.getByText("code-review", { exact: true })).toBeVisible();
  });
  await withTestData("offline", async (page) => {
    await openUpdates(page);
    await page.getByRole("button", { name: "Check now" }).click();
    await expect(
      page.getByRole("region", { name: "Notifications" })
    ).toContainText("GitHub couldn't be reached");
    await findSkills(page, "someone/else");
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "couldn't be reached"
    );
    await openSettings(page);
    await page.getByRole("button", { name: "Connect GitHub CLI" }).click();
    await expect(page.getByRole("region", { name: "GitHub" })).toContainText(
      "couldn't be reached"
    );
  });
});
