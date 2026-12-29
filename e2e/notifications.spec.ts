import { expect, test, type Page } from "@playwright/test";
import { gate } from "../src/core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { loadoutBridgeChannels } from "../src/shared/loadout-bridge";
import {
  checkForUpdates,
  installSkill,
  openSettings,
  openSkill,
  openUpdates,
  setTargetEnabled,
  waitForFontsAndFrame,
} from "./loadout-ui";
import {
  useElectronFixture,
  setPageZoom,
  holdWriteFailure,
  finishCooldown,
} from "./electron-fixture";

const fixture = useElectronFixture();
const {
  isolatedEnvironment,
  launchLoadout,
  launchNarrowWindowWithSkillSource,
  openWithMixedDrift,
} = fixture;

async function removePdfTools(page: Page) {
  const skill = await openSkill(page, "pdf-tools");
  const trigger = skill.getByRole("button", { name: /^Remove from Library/ });
  await trigger.press("Enter");

  return {
    trigger,
    confirm: page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remove from Library" }),
  };
}

test("keeps keyboard focus on Try again while a repeated check runs", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  fixture.github.simulateRateLimit(1);
  await checkForUpdates(window);
  const retry = window.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeEnabled();
  const responses = gate();
  fixture.github.pauseResponsesUntil(responses.waiting);

  try {
    await retry.press("Enter");
    await expect(retry).toBeDisabled();
    await waitForFontsAndFrame(window);
    await expect(retry).toBeFocused();
    await expect(retry).toHaveCSS("opacity", "1");
    await expect(retry).toHaveCSS("outline-style", "dashed");
  } finally {
    responses.release();
  }
});

test("keeps Updates steady throughout a delayed Skill Update Check", async () => {
  const { window } = await openWithMixedDrift();
  await openUpdates(window);
  const main = window.getByRole("main");
  const button = window.getByRole("button", {
    name: /^(Check now|Checking…)$/,
  });
  // Modified and deleted copies are nothing to decide.
  const row = main.locator(".all-clear");
  await expect(row).toBeVisible();
  await window.emulateMedia({ reducedMotion: "no-preference" });

  async function bounds() {
    for (const element of [main, row, button]) {
      expect(
        await element.evaluate((el) => el.scrollWidth - el.clientWidth)
      ).toBeLessThanOrEqual(0);
    }

    return { row: await row.boundingBox() };
  }

  const before = await bounds();
  const responses = gate();
  fixture.github.pauseResponsesUntil(responses.waiting);

  try {
    await button.press("Enter");
    await expect(button).toHaveText("Checking…");
    await expect(button).toBeDisabled();
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("outline-style", "dashed");
    const icon = button.locator("svg");
    await expect(icon).toHaveCSS("animation-name", "spin");
    expect(await bounds()).toEqual(before);
    await window.emulateMedia({ reducedMotion: "reduce" });
    await expect(icon).toHaveCSS("animation-name", "none");
  } finally {
    responses.release();
  }

  await expect(window.getByText("All Skills are up to date.")).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(button).toHaveAccessibleDescription(/^Check again at /);
  expect(await bounds()).toEqual(before);
});

test("reveals the latest notification in a crowded stack and pauses its expiry when scrolled away", async () => {
  fixture.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const app = await launchLoadout({
    ...isolatedEnvironment(),
    LOADOUT_WINDOW_WIDTH: "640",
    LOADOUT_WINDOW_HEIGHT: "480",
  });
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  // Reserve enough space to push the result below the visible area even
  // after checkForUpdates dismisses earlier notifications.
  await window.addStyleTag({
    content: '.toasts::before { content: ""; height: 240px; }',
  });
  await window.clock.install();
  await checkForUpdates(window);
  const region = window.getByRole("region", { name: "Notifications" });
  const result = region.getByRole("status");
  await expect(result).toBeInViewport({ ratio: 1 });
  await region.evaluate((el) => (el.scrollTop = 0));
  await expect(result).not.toBeInViewport();
  await waitForFontsAndFrame(window);
  await window.clock.fastForward(4100);
  await expect(result).toBeAttached();
  await region.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(result).toBeInViewport({ ratio: 1 });
  await waitForFontsAndFrame(window);
  await window.clock.fastForward(4100);
  await expect(result).toBeHidden();
});

test("expires a completion taller than the stack at high zoom", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await window.clock.install();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(3)
  );
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await window.mouse.move(0, 0);
  const stack = window.getByRole("region", { name: "Notifications" });
  await expect
    .poll(() => stack.evaluate((el) => el.scrollHeight > el.clientHeight))
    .toBe(true);
  await waitForFontsAndFrame(window);
  await window.clock.fastForward(4100);
  await expect(stack).toBeHidden({ timeout: 1000 });
});

test("shows a notification while its empty status is first rendered", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  const firstFrame = await window.locator(".toasts").evaluateHandle((stack) => {
    const sample = { visible: "", status: "" };
    const observer = new MutationObserver(() => {
      const status = stack.querySelector('[role="status"]');

      if (!status) {
        return;
      }

      observer.disconnect();
      requestAnimationFrame(() => {
        sample.visible = status.parentElement!.innerText;
        sample.status = status.textContent;
      });
    });
    observer.observe(stack, { childList: true });

    return sample;
  });
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  const message = "Added pdf-tools to your Library.";
  await expect(window.getByRole("status")).toHaveText(message);
  await waitForFontsAndFrame(window);
  expect(await firstFrame.jsonValue()).toEqual({
    visible: message,
    status: "",
  });
});

test("keeps Settings focus and notification dismissal visible at 500% zoom", async () => {
  fixture.github.publish("acme/slides", { files: slidesFiles });
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  const row = await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await installSkill(window, "acme/slides", "slides");
  const { confirm } = await removePdfTools(window);
  await confirm.press("Enter");
  await expect(row).toHaveCount(0);

  await setPageZoom(app, window, 5);
  await waitForFontsAndFrame(window);
  await openSettings(window);
  const heading = window.getByRole("heading", {
    name: "Settings",
    exact: true,
  });
  await expect(heading).toBeFocused();
  const stack = window.getByRole("region", { name: "Notifications" });
  const bounds = (await heading.boundingBox())!;
  expect
    .soft(bounds.y + bounds.height)
    .toBeLessThanOrEqual((await stack.boundingBox())!.y);
  const dismiss = stack
    .getByRole("button", { name: /^Dismiss notification/ })
    .first();
  await dismiss.focus();
  expect((await dismiss.boundingBox())!.height).toBeGreaterThanOrEqual(24);
  await expect(dismiss).toBeInViewport({ ratio: 1, timeout: 1000 });
  await dismiss.click({ trial: true });
});

test("keeps the last action on a page reachable below a persistent notification", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  fixture.github.simulateRateLimit();
  await checkForUpdates(window);
  const skill = await openSkill(window, "pdf-tools");
  const dismiss = window.getByRole("button", {
    name: /^Dismiss notification: GitHub/,
  });
  await expect(dismiss).toBeVisible();
  const main = window.getByRole("main");
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await waitForFontsAndFrame(window);
  const remove = skill.getByRole("button", { name: /^Remove from Library/ });
  const bounds = (await remove.boundingBox())!;
  const toast = window.getByRole("region", { name: "Notifications" });
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(
    (await toast.boundingBox())!.y
  );
  await remove.click({ trial: true });
  await remove.focus();
  await window.keyboard.press("Tab");
  await expect(
    toast.getByRole("button", { name: "Set up in Settings" })
  ).toBeFocused();
  await window.keyboard.press("Tab");
  await expect(dismiss).toBeFocused();
  await window.keyboard.press("Escape");
  await expect(dismiss).toBeHidden();
  await expect(remove).toBeFocused();
});

test("keeps Update reachable above notifications through failure and keyboard retry", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await setPageZoom(app, page, 1.25);
  const names = ["alpha", "bravo", "charlie", "delta"];

  for (const name of names) {
    fixture.github.publish(`acme/${name}`, { files: namedSkillFiles(name) });
    await installSkill(page, `acme/${name}`, name);
    fixture.github.publish(`acme/${name}`, {
      files: {
        "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Revised.`),
      },
    });
  }

  const repository = "acme/pdf-tools";
  await installSkill(page, repository, "pdf-tools");
  fixture.github.publish(repository, { files: revisedPdfToolsFiles });
  await checkForUpdates(page);
  const notice = page.getByRole("region", { name: "Notifications" });
  await notice.hover();
  const update = page.getByRole("button", { name: "Update pdf-tools" });

  async function expectUpdateAboveNotice() {
    await waitForFontsAndFrame(page);
    await expect(update).toBeFocused();
    const button = (await update.boundingBox())!;
    expect(button.y + button.height).toBeLessThanOrEqual(
      (await notice.boundingBox())!.y
    );
  }

  await page.getByRole("link", { name: /in pdf-tools/ }).press("Tab");
  await expectUpdateAboveNotice();
  await update.click({ trial: true, timeout: 2000 });
  fixture.github.publish(repository, {
    files: revisedPdfToolsFiles,
    private: true,
  });
  const pending = gate();
  fixture.github.pauseResponsesUntil(pending.waiting);

  try {
    await page.keyboard.press("Enter");
    await expect(update).toBeDisabled();
    await expectUpdateAboveNotice();
  } finally {
    pending.release();
  }

  const error = page.getByRole("alert");
  await expect(error).toContainText("couldn't apply the update");
  await expect(update).toHaveCount(0);
  // It was the last one, so the row before it takes over.
  await expect(
    page.getByRole("button", { name: "Update delta" })
  ).toBeFocused();
  // The unavailable Source needs a fresh check before its update can be applied.
  fixture.github.publish(repository, { files: revisedPdfToolsFiles });
  await finishCooldown(app);
  await page.getByRole("button", { name: "Check now" }).press("Enter");
  await expect(update).toBeEnabled();
  await update.press("Space");
  await expect(update).toHaveCount(0);
  await expect(error).toBeHidden();
  await expect(notice).toContainText("Updated pdf-tools.");
});

test("a modal confirmation isolates the shell and notifications in Chromium's accessibility tree", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  fixture.github.simulateRateLimit(3600);
  await checkForUpdates(window);
  const skill = await openSkill(window, "pdf-tools");
  const topBar = window.getByRole("banner", { includeHidden: true });
  const session = await window.context().newCDPSession(window);

  async function exposed() {
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const active = nodes.filter((node) => !node.ignored);

    return {
      banner: active.some((node) => node.role?.value === "banner"),
      navigation: active.some((node) => node.role?.value === "navigation"),
      dismiss: active.some(
        (node) =>
          node.role?.value === "button" &&
          node.name?.value.startsWith("Dismiss notification")
      ),
      dialog: active.some((node) => node.role?.value === "alertdialog"),
    };
  }

  const shell = {
    banner: true,
    navigation: true,
    dismiss: true,
    dialog: false,
  };

  try {
    await expect.poll(exposed).toEqual(shell);
    await expect(topBar).toHaveCSS("-webkit-app-region", "drag");
    await skill
      .getByRole("button", { name: /^Remove from Library/ })
      .press("Enter");
    await expect.poll(exposed).toEqual({
      banner: false,
      navigation: false,
      dismiss: false,
      dialog: true,
    });
    await expect(topBar).toHaveCSS("-webkit-app-region", "no-drag");
    await window.keyboard.press("Escape");
    await expect.poll(exposed).toEqual(shell);
    await expect(topBar).toHaveCSS("-webkit-app-region", "drag");
  } finally {
    await session.detach();
  }
});

test("keeps the focused removal action in view when an error shifts the page", async () => {
  const app = await launchNarrowWindowWithSkillSource();
  const window = await app.firstWindow();
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  const failRemoval = await holdWriteFailure(
    app,
    loadoutBridgeChannels.removeSkillFromLibrary
  );
  const { trigger, confirm } = await removePdfTools(window);
  await confirm.press("Enter");
  await expect(trigger).toHaveAttribute("aria-disabled", "true");
  await expect(trigger).toBeFocused();
  await failRemoval.evaluate((fail) => fail());
  await expect(window.getByRole("alert")).toContainText("Test write failure");
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });
});

test("keeps keyboard focus on Updates above notifications in forced colours at 200% zoom", async () => {
  const { app, window } = await openWithMixedDrift();
  const native = await app.browserWindow(window);
  await native.evaluate((win) => win.setSize(640, 480));
  await setPageZoom(app, window, 2);
  await expect.poll(() => window.evaluate(() => innerWidth)).toBe(320);
  await window.emulateMedia({
    forcedColors: "active",
    reducedMotion: "reduce",
  });
  fixture.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(window);
  await finishCooldown(app);
  fixture.github.simulateRateLimit(3600);
  await checkForUpdates(window);
  const notices = window.getByRole("region", { name: "Notifications" });
  await expect(notices.getByRole("alert")).toBeVisible();
  const main = window.getByRole("main");
  await window.getByRole("button", { name: "Check now" }).focus();
  const update = window.getByRole("button", { name: "Update… pdf-tools" });

  for (const action of [
    window.getByRole("link", { name: /^See what changed/ }),
    update,
  ]) {
    await window.keyboard.press("Tab");
    await expect(action).toBeFocused();
    await expect(action).toHaveCSS("outline-style", "solid");
    await waitForFontsAndFrame(window);
    const box = (await action.boundingBox())!;
    // Include the 2px focus outline and its 2px offset at both edges.
    expect(box.y - 4).toBeGreaterThanOrEqual((await main.boundingBox())!.y);
    expect(box.y + box.height + 4).toBeLessThanOrEqual(
      (await notices.boundingBox())!.y
    );
    await action.click({ trial: true });
  }

  await update.press("Enter");
  await window
    .getByRole("alertdialog")
    .getByRole("button", { name: "Cancel" })
    .press("Enter");
  await expect(update).toBeFocused();
});
