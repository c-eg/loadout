// Interactions with the built app shared by the Electron smoke tests and
// scripts/capture-screenshots.mjs. Each helper returns only once the change is
// visible, so callers can read files on disk straight afterwards. Node runs this
// file directly from the screenshot script, so keep imports type-only and
// avoid Playwright Test's `expect`, which needs the test runner.
import type { Locator, Page } from "@playwright/test";
import type { Appearance } from "../src/shared/loadout-bridge";

/**
 * Tells the page its window regained focus, as when the user comes back from
 * the app that changed files on disk. Loadout looks again at Targets and the
 * Library then, not on every switch between its screens.
 */
export async function regainFocus(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

/** The first question a first launch asks. */
export function setupHeading(page: Page): Locator {
  return page.getByRole("heading", {
    name: "Which AI tools should Loadout manage?",
  });
}

/**
 * Switches to a screen from the top bar, skipping first-launch setup. Screens
 * keep what the user left open, such as an unfinished Add Skills page, so this
 * waits for nothing on them.
 */
export async function showScreen(page: Page, name: string): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" });
  const tab = nav.getByRole("button", { name, exact: true });
  const menu = nav.getByRole("button", { name: "Menu" });
  const setup = page.locator(".setup-page");
  // firstWindow() can resolve before the top bar mounts, and setup hides it
  // once the Library turns out to be empty.
  await tab.or(menu).or(setup).first().waitFor();
  await page
    .locator('.skeleton[data-shape="library"]')
    .waitFor({ state: "detached" });

  if (await setup.isVisible()) {
    const skip = page.getByRole("button", { name: "Skip", exact: true });
    const next = page.getByRole("button", { name: "Next", exact: true });
    const field = setup.getByRole("textbox");

    // Step 1 says Next when there is no AI tool to tick.
    if (!(await field.isVisible())) {
      await skip.or(next).click();
    }

    await field.waitFor();
    await skip.click();
  }

  await tab.or(menu).first().waitFor();

  if (await tab.isVisible()) {
    await tab.click();

    return;
  }

  // A narrow top bar swaps the tabs for a menu.
  await menu.click();
  await nav
    .getByRole("list", { name: "Screens" })
    .getByRole("button", { name, exact: true })
    .click();
}

/** Shows every Skill, leaving any page the user had open in the Library. */
export async function openLibrary(page: Page): Promise<void> {
  await showScreen(page, "Library");
  // The brand leads here from anywhere. It hides at the highest zoom.
  await page.locator(".app-name").dispatchEvent("click");
  await page.locator(".shelf-view").waitFor();
}

/** Settings starts with the AI tools. */
export async function openSettings(page: Page): Promise<void> {
  await showScreen(page, "Settings");
  await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
  await page.waitForFunction(
    () => !document.querySelector(".settings-page .skeleton")
  );
}

/** Updates is a page of the Library. Stays there if it is already open. */
export async function openUpdates(page: Page): Promise<void> {
  const heading = page.getByRole("heading", { level: 1, name: "Updates" });

  if (!(await heading.isVisible())) {
    await openLibrary(page);
    await chooseSideItem(page, /^Updates/, { value: "updates" });
  }

  await page.getByRole("button", { name: "Check now" }).waitFor();
}

/** Uses the Library's side list, or the menu that replaces it when narrow. */
async function chooseSideItem(
  page: Page,
  name: RegExp,
  option: { value: string } | { label: string }
): Promise<void> {
  const side = page
    .getByRole("navigation", { name: "Skills by AI tool" })
    .getByRole("button", { name });

  if (await side.isVisible()) {
    await side.click();
  } else {
    await page
      .getByRole("combobox", { name: "Show Skills for" })
      .selectOption(option);
  }
}

/** Where Loadout puts an AI tool's copies, as its own bridge reports it. */
export async function skillsFolderOf(
  page: Page,
  targetName: string
): Promise<string | undefined> {
  const targets = await page.evaluate(() => window.loadout.listTargets());

  return targets.find(({ name }) => name === targetName)?.skillsFolder;
}

export async function openTool(page: Page, targetName: string): Promise<void> {
  await openLibrary(page);
  await chooseSideItem(page, new RegExp(`^${targetName}`), {
    label: targetName,
  });
}

export async function openSkill(
  page: Page,
  skillName: string
): Promise<Locator> {
  await openLibrary(page);
  await libraryRow(page, skillName).getByRole("button").first().click();
  const skill = page.getByRole("article", { name: skillName, exact: true });
  await skill.waitFor();

  return skill;
}

/** Wait for the other choices to become available again after saving. */
export async function setAppearance(
  page: Page,
  choice: Appearance
): Promise<void> {
  const group = page.getByRole("radiogroup", { name: "Theme" });
  await group.getByRole("radio", { name: choice }).check();
  await group
    .getByRole("radio", { disabled: true })
    .first()
    .waitFor({ state: "detached" });
  await group.getByRole("radio", { name: choice, checked: true }).waitFor();
}

async function withPageStyle<T>(
  page: Page,
  content: string,
  capture: () => Promise<T>
): Promise<T> {
  const tag = await page.addStyleTag({ content });

  try {
    return await capture();
  } finally {
    await tag.evaluate((style) => {
      style.parentNode?.removeChild(style);
    });
  }
}

// Loadout scrolls below its pinned top bar. Let the page grow to fit the content,
// but never shrink below the window, or the side list stops short.
const fullHeightStyle =
  ".app-shell { min-height: max-content; } .app-shell, .app-content { overflow: visible; }";

export function withFullHeightPage<T>(
  page: Page,
  capture: () => Promise<T>
): Promise<T> {
  return withPageStyle(page, fullHeightStyle, capture);
}

export async function waitForFontsAndFrame(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });
}

/** Capture a stable PNG at the current zoom, including offscreen content by default. */
export function capturePagePng(
  page: Page,
  { fullPage = true } = {}
): Promise<Buffer> {
  const style = `
    ${fullPage ? fullHeightStyle : ""}
    *, *::before, *::after {
      animation: none !important;
      transition: none !important;
      caret-color: transparent !important;
    }
  `;

  return withPageStyle(page, style, async () => {
    await waitForFontsAndFrame(page);
    const session = await page.context().newCDPSession(page);

    try {
      // Chromium clips in device-independent pixels (contentSize). Using
      // CSS pixels as Playwright does crops the right and bottom when zoomed in.
      const bounds = fullPage
        ? (await session.send("Page.getLayoutMetrics")).contentSize
        : undefined;
      const { data } = await session.send(
        "Page.captureScreenshot",
        bounds
          ? { captureBeyondViewport: true, clip: { ...bounds, scale: 1 } }
          : {}
      );

      return Buffer.from(data, "base64");
    } finally {
      await session.detach();
    }
  });
}

/** A Skill in the Library's list. Other pages list the same names. */
export function libraryRow(page: Page, skillName: string): Locator {
  return page
    .getByRole("listitem", { name: skillName, exact: true })
    .and(page.locator("[data-skill]"));
}

/**
 * Switches snap back on click and flip only once the change lands, so
 * the switch reaching `on` marks the change as done.
 */
export async function setSwitch(
  scope: Page | Locator,
  name: string,
  on: boolean
): Promise<void> {
  const toggle = scope.getByRole("switch", { name, exact: true });

  if ((await toggle.isChecked()) !== on) {
    await toggle.click();
  }

  await scope.getByRole("switch", { name, exact: true, checked: on }).waitFor();
}

/**
 * Turning off an AI tool that holds Skills asks first, so use
 * `disableTarget` for one.
 */
export async function setTargetEnabled(
  page: Page,
  targetName: string,
  enabled: boolean
): Promise<void> {
  await openSettings(page);
  await setSwitch(page, `Manage Skills for ${targetName}`, enabled);
}

const stopChoices = {
  "keep files": /^Leave /,
  "clean up": /^Delete /,
};

/**
 * Stops managing an AI tool that holds Skills, answering the question about
 * what happens to them.
 */
export async function disableTarget(
  page: Page,
  targetName: string,
  managedSkills: keyof typeof stopChoices
): Promise<void> {
  await openSettings(page);
  const name = `Manage Skills for ${targetName}`;
  await page.getByRole("switch", { name, exact: true, checked: true }).click();
  await page
    .getByRole("alertdialog", { name: `Stop managing ${targetName}?` })
    .getByRole("button", { name: stopChoices[managedSkills] })
    .click();
  await page
    .getByRole("switch", { name, exact: true, checked: false })
    .waitFor();
}

/** Chooses what a list of Skills shows, such as `/^On /`. */
export async function chooseFilter(
  page: Page,
  name: string | RegExp
): Promise<void> {
  await page.getByRole("button", { name: /^Show: / }).click();
  const menu = page.getByRole("list", { name: "Show" });
  await menu.getByRole("button", { name }).click();
  await menu.waitFor({ state: "hidden" });
}

/** Turns off every Skill in one AI tool and returns the report once it shows. */
export async function turnOffEverySkill(
  page: Page,
  targetName: string
): Promise<string> {
  await openTool(page, targetName);
  await chooseFilter(page, /^On /);
  await page.getByRole("button", { name: "Turn off all Skills…" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /^Turn off \d+ Skills$/ })
    .click();
  const report = page
    .getByRole("region", { name: "Notifications" })
    .getByRole("status")
    .filter({ hasText: /^Turned off/ });
  await report.waitFor();

  return (await report.textContent()) ?? "";
}

/** Opens Add Skills and searches a repository, without choosing anything. */
export async function findSkills(
  page: Page,
  repository: string
): Promise<void> {
  await openLibrary(page);
  await page.getByRole("button", { name: "Add Skills" }).first().click();
  await page
    .getByRole("textbox", { name: "GitHub repository" })
    .fill(repository);
  await page.getByRole("button", { name: "Find Skills" }).click();
}

/**
 * Adds several Skills from one repository, turning them on in every AI tool
 * Loadout manages. Expects none of them to have a folder there already.
 */
export async function installSkills(
  page: Page,
  repository: string,
  names: string[]
): Promise<void> {
  await findSkills(page, repository);

  for (const name of names) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }

  const tools = page
    .getByRole("region", { name: "Turn on in" })
    .locator(".tool-ticks")
    .getByRole("checkbox");

  for (const tool of await tools.all()) {
    await tool.check();
  }

  await page.getByRole("button", { name: /^Add \d+ Skills?$/ }).click();

  for (const name of names) {
    await libraryRow(page, name).waitFor();
  }
}

/** Adds one Skill, as `installSkills` does, and returns its Library row. */
export async function installSkill(
  page: Page,
  repository: string,
  skillName: string
): Promise<Locator> {
  await installSkills(page, repository, [skillName]);

  return libraryRow(page, skillName);
}

/**
 * Connects through Settings and waits for the account to show. Needs a fake
 * GitHub CLI and GitHub, so no real account is used.
 */
export async function connectGitHubCli(page: Page): Promise<void> {
  await openSettings(page);
  await page.getByRole("button", { name: "Connect GitHub CLI" }).click();
  await page
    .getByRole("region", { name: "GitHub" })
    .getByText("Connected to GitHub CLI as @octocat", { exact: true })
    .waitFor();
}

export async function dismissNotifications(page: Page): Promise<void> {
  const notifications = page.getByRole("region", { name: "Notifications" });
  const dismiss = notifications
    .getByRole("button", {
      name: /^Dismiss notification/,
    })
    .first();

  while (await dismiss.isVisible()) {
    await dismiss.click();
  }
}

/**
 * Checks from Updates and waits for a fresh visible result. The button then
 * stays unavailable until Loadout can check again.
 */
export async function checkForUpdates(page: Page): Promise<void> {
  await openUpdates(page);
  await dismissNotifications(page);
  const notifications = page.getByRole("region", { name: "Notifications" });
  await page.getByRole("button", { name: "Check now" }).click();
  await notifications
    .getByRole("status")
    .or(notifications.getByRole("alert"))
    .waitFor();
}
