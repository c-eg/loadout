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

/**
 * Switches to a screen from the top bar. Screens keep what the user left open,
 * such as an unfinished Add Skill flow, so this waits for nothing on them.
 */
export async function showScreen(page: Page, name: string): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" });
  const tab = nav.getByRole("button", { name, exact: true });
  const menu = nav.getByRole("button", { name: "Menu" });
  // firstWindow() can resolve before the top bar mounts. Wait for either
  // layout before deciding which control to use.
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

// Each screen shows its heading at once and its content only after loading, so
// wait for the loading message to go as well.
async function openScreen(
  page: Page,
  name: string,
  loadingMessage: string
): Promise<void> {
  await showScreen(page, name);
  await page.getByRole("heading", { name, exact: true }).waitFor();
  await page.getByText(loadingMessage).waitFor({ state: "hidden" });
}

export function openLibrary(page: Page): Promise<void> {
  return openScreen(page, "Library", "Opening your Library…");
}

export function openTargets(page: Page): Promise<void> {
  return openScreen(page, "AI Tools", "Looking for AI tools on this computer…");
}

export function openSettings(page: Page): Promise<void> {
  return openScreen(page, "Settings", "Checking sign-in…");
}

/** Wait for the other choices to become available again after saving. */
export async function setAppearance(
  page: Page,
  choice: Appearance
): Promise<void> {
  const group = page.getByRole("radiogroup", { name: "Appearance" });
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

// Loadout scrolls below its pinned top bar. Let the page grow to fit the content.
const fullHeightStyle =
  ".app-shell, .app-content { height: auto; overflow: visible; }";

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

/**
 * Scoped to the Library's Managed Skills because the Add Skill picker also labels
 * its choices with Skill names.
 */
export function libraryRow(page: Page, skillName: string): Locator {
  return page
    .getByRole("group", { name: "Managed Skills" })
    .getByRole("listitem", { name: skillName, exact: true });
}

export async function expandSkillRow(row: Locator): Promise<void> {
  await row.getByRole("button", { name: /^Expand /, expanded: false }).click();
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

/** A temporary home may be long enough for the Target to shorten its path. */
export async function revealTargetPath(page: Page, targetName: string) {
  const row = page.getByRole("listitem", { name: targetName, exact: true });
  await row.waitFor();
  await waitForFontsAndFrame(page);
  const full = row.getByRole("button", { name: `Full path for ${targetName}` });
  if (await full.isVisible()) await full.click();
}

export interface TruncatedTargetPath {
  target: string;
  path: string;
  scrollWidth: number;
  clientWidth: number;
}

/**
 * Check shortened paths against their full one-line width. Older builds
 * clip the visible code element itself instead of offering Full path.
 */
export async function truncatedTargetPaths(
  page: Page
): Promise<TruncatedTargetPath[]> {
  await waitForFontsAndFrame(page);
  return page.locator(".target-row").evaluateAll((rows) =>
    rows.flatMap((row) => {
      const path = row.querySelector<HTMLElement>(
        '.target-path:has([aria-expanded="false"]) .target-path-measure, code.target-path'
      );
      if (!path || path.scrollWidth <= path.clientWidth) {
        return [];
      }
      return [
        {
          target: row.getAttribute("aria-label") ?? "",
          path: path.dataset.path ?? path.textContent ?? "",
          scrollWidth: path.scrollWidth,
          clientWidth: path.clientWidth,
        },
      ];
    })
  );
}

/** Throws unless every Skills Folder path on the Targets screen shows in full. */
export async function assertFullTargetPaths(page: Page): Promise<void> {
  const truncated = await truncatedTargetPaths(page);
  if (truncated.length > 0) {
    const rows = truncated.map(
      ({ target, path, scrollWidth, clientWidth }) =>
        `${target}: ${path} (${scrollWidth}px in ${clientWidth}px)`
    );
    throw new Error(
      `Skills Folder paths are cut off. Use a shorter temp root or a wider window.\n${rows.join("\n")}`
    );
  }
}

/**
 * Disabling a Target that holds Managed Skills asks first, so use
 * `disableTarget` for one.
 */
export async function setTargetEnabled(
  page: Page,
  targetName: string,
  enabled: boolean
): Promise<void> {
  await openTargets(page);
  await setSwitch(page, `Manage Skills for ${targetName}`, enabled);
}

const disableChoices = {
  "keep files": "Stop and keep files",
  "clean up": "Stop and delete unchanged copies",
};

/**
 * Disables an enabled Target that holds Managed Skills, answering the
 * question that asks what to do with them.
 */
export async function disableTarget(
  page: Page,
  targetName: string,
  managedSkills: keyof typeof disableChoices
): Promise<void> {
  await openTargets(page);
  const name = `Manage Skills for ${targetName}`;
  await page.getByRole("switch", { name, exact: true, checked: true }).click();
  const dialog = page.getByRole("alertdialog", {
    name: `Stop managing Skills for ${targetName}?`,
  });
  if (managedSkills === "clean up") {
    await dialog
      .getByRole("radio", { name: "Delete unchanged copies" })
      .check();
  }
  await dialog
    .getByRole("button", { name: disableChoices[managedSkills] })
    .click();
  await page
    .getByRole("switch", { name, exact: true, checked: false })
    .waitFor();
}

/**
 * Removes the Managed Skills from an enabled Target and returns the report
 * once it shows.
 */
export async function removeAllManagedSkills(
  page: Page,
  targetName: string
): Promise<string> {
  await openTargets(page);
  const name = "Remove all Managed Skills";
  const row = page.getByRole("listitem", { name: targetName, exact: true });
  await row
    .getByRole("button", { name: `More actions for ${targetName}` })
    .click();
  await row.getByRole("menuitem", { name }).click();
  await page.getByRole("alertdialog").getByRole("button", { name }).click();
  const report = page
    .getByRole("region", { name: "Notifications" })
    .getByRole("status")
    .filter({ hasText: /^Loadout (removed|didn't remove)/ });
  await report.waitFor();
  return (await report.textContent()) ?? "";
}

async function findSkills(page: Page, repository: string) {
  await openLibrary(page);
  await page
    .getByRole("button", { name: /^Add (Skill|your first Skill|to Library)$/ })
    .click();
  await page
    .getByRole("textbox", { name: "GitHub repository" })
    .fill(repository);
  await page.getByRole("button", { name: "Find Skill" }).click();
}

/** Review the selection, leaving any matching folders untouched. */
async function installSelection(page: Page) {
  await page
    .getByRole("button", { name: /^Review (installation|folders)$/ })
    .click();
  await page
    .getByRole("button", { name: /^(Install \d+ Skills?|Add to Library)$/ })
    .click();
}

/** Choose several Skills from one repository, keeping the default Targets. */
export async function installSkills(
  page: Page,
  repository: string,
  names: string[]
) {
  await findSkills(page, repository);
  for (const name of names) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }
  await installSelection(page);
  for (const name of names) await libraryRow(page, name).waitFor();
}

/**
 * Adds the only Skill in `repository` to the Library and any enabled Targets.
 * Returns its Library row once it appears.
 */
export async function installSkill(
  page: Page,
  repository: string,
  skillName: string
): Promise<Locator> {
  await findSkills(page, repository);
  await page.getByRole("region", { name: skillName }).waitFor();
  await installSelection(page);
  const row = libraryRow(page, skillName);
  await row.waitFor();
  return row;
}

/**
 * Signs in through Settings and waits for the account to show. The main process
 * must answer GitHub's device flow, such as with a fake GitHub account.
 */
export async function signInWithGitHub(page: Page): Promise<void> {
  await openSettings(page);
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await page.getByText(/^Signed in as @/).waitFor();
}

export async function dismissNotifications(page: Page): Promise<void> {
  const notifications = page.getByRole("region", { name: "Notifications" });
  const dismiss = notifications
    .getByRole("button", {
      name: /^Dismiss notification/,
    })
    .first();
  while (await dismiss.isVisible()) await dismiss.click();
}

/**
 * Wait for a fresh visible result. A successful check leaves the button
 * unavailable until the cooldown expires.
 */
export async function checkForUpdates(page: Page): Promise<void> {
  await dismissNotifications(page);
  const notifications = page.getByRole("region", { name: "Notifications" });
  await page.getByRole("button", { name: "Check for Updates" }).click();
  await notifications
    .getByRole("status")
    .or(notifications.getByRole("alert"))
    .waitFor();
}
