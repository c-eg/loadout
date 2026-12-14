// Interactions with the built app shared by the Electron smoke tests and
// scripts/capture-screenshots.mjs. Each helper returns only once the change is
// visible, so callers can read files on disk straight afterwards. Node runs this
// file directly from the screenshot script, so keep imports type-only and
// avoid Playwright Test's `expect`, which needs the test runner.
import type { Locator, Page } from "@playwright/test";

export async function openLibrary(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("heading", { name: "Library", exact: true }).waitFor();
}

export async function openTargets(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Targets" }).click();
  await page.getByRole("heading", { name: "Targets", exact: true }).waitFor();
}

export async function openSettings(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
}

/**
 * Scoped to the Library's Skills list because the Add Skill picker also labels
 * its choices with Skill names.
 */
export function libraryRow(page: Page, skillName: string): Locator {
  return page
    .getByRole("list", { name: "Skills" })
    .getByRole("listitem", { name: skillName });
}

/**
 * Target switches snap back on click and flip only once the change lands, so
 * the switch reaching `on` marks the change as done.
 */
export async function setSwitch(
  scope: Page | Locator,
  name: string,
  on: boolean
): Promise<void> {
  const target = scope.getByRole("switch", { name, exact: true });
  if ((await target.isChecked()) !== on) {
    await target.click();
  }
  await scope.getByRole("switch", { name, exact: true, checked: on }).waitFor();
}

export async function setTargetEnabled(
  page: Page,
  targetName: string,
  enabled: boolean
): Promise<void> {
  await openTargets(page);
  await setSwitch(page, `Enable ${targetName}`, enabled);
}

/**
 * Installs the only Skill in `repository` into the Targets enabled by default
 * and returns its Library row once it appears.
 */
export async function installSkill(
  page: Page,
  repository: string,
  skillName: string
): Promise<Locator> {
  await openLibrary(page);
  await page.getByRole("button", { name: "Add Skill" }).click();
  await page
    .getByRole("textbox", { name: "GitHub repository" })
    .fill(repository);
  await page.getByRole("button", { name: "Find Skill" }).click();
  await page.getByRole("region", { name: skillName }).waitFor();
  await page.getByRole("button", { name: "Install Skill" }).click();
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
  await page
    .getByRole("status")
    .filter({ hasText: /^Signed in as @/ })
    .waitFor();
}

/**
 * Checks every Library Skill for updates and waits until the Library has
 * reloaded with the results.
 */
export async function checkForUpdates(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Check for Updates" }).click();
  await page
    .getByRole("button", { name: "Check for Updates", disabled: false })
    .waitFor();
}
