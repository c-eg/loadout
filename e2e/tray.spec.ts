import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { runHidden } from "../scripts/hidden-process";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "../src/core/testing/skill-fixtures";
import {
  installSkill,
  libraryRow,
  openSettings,
  setSwitch,
  setTargetEnabled,
  waitForFontsAndFrame,
} from "./loadout-ui";
import { useElectronFixture, chooseUpdates } from "./electron-fixture";

const fixture = useElectronFixture();
const { isolatedEnvironment, launchLoadout } = fixture;

test("@smoke Windows sign-in updates a hidden Library and relaunch restores its existing screen", async () => {
  test.skip(process.platform !== "win32");
  const env = { ...isolatedEnvironment(), LOADOUT_HEADLESS: "0" };
  const preload = ["-r", join(import.meta.dirname, "windows-desktop.cjs")];

  function start(switches: string[] = []) {
    return launchLoadout(env, switches, preload);
  }

  fixture.github.publish("acme/tools", { files: pdfToolsFiles });
  await fixture.sandbox.installClaudeCode();
  const first = await start();
  const page = await first.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkill(page, "acme/tools", "pdf-tools");
  await openSettings(page);
  const switches = [
    "Start Loadout with Windows",
    "Minimise to tray",
    "Close to tray",
  ];

  for (const name of switches) {
    await setSwitch(page, name, true);
  }

  await chooseUpdates(page, "Install it");
  await first.close();

  fixture.github.publish("acme/tools", { files: revisedPdfToolsFiles });
  const requests = fixture.github.branchRequests.length;
  const app = await start(["--loadout-sign-in"]);
  const restored = await app.firstWindow();
  const win = await app.browserWindow(restored);

  function visible() {
    return win.evaluate((window) => window.isVisible());
  }

  const copy = join(
    fixture.homeDir,
    ".claude",
    "skills",
    "pdf-tools",
    "SKILL.md"
  );
  await expect(libraryRow(restored, "pdf-tools")).toContainText(
    "Updated instructions."
  );
  expect(await readFile(copy, "utf8")).toBe(revisedPdfToolsFiles["SKILL.md"]);
  expect(await visible()).toBe(false);
  const exe = await app.evaluate(() => process.execPath);

  function relaunch(...args: string[]) {
    return runHidden(
      exe,
      [
        ...preload,
        join(import.meta.dirname, "../out/main/index.js"),
        `--user-data-dir=${fixture.sandbox.root}`,
        ...args,
      ],
      10000,
      env
    );
  }

  await relaunch();
  await expect.poll(visible).toBe(true);
  await openSettings(restored);

  for (const name of switches) {
    await expect(restored.getByRole("switch", { name })).toBeChecked();
  }

  await win.evaluate((window) => window.close());
  await expect.poll(visible).toBe(false);
  await relaunch();
  await expect.poll(visible).toBe(true);
  await expect(
    restored.getByRole("heading", { name: "Windows" })
  ).toBeVisible();
  expect(fixture.github.branchRequests).toHaveLength(requests + 1);
  expect(app.windows()).toHaveLength(1);
  await chooseUpdates(restored, "Let me choose");
  // Reaching the choice can scroll Settings. Start at the top for the
  // heading focus checks below, before scrolling it on purpose.
  const main = restored.getByRole("main");
  await main.evaluate((region) => region.scrollTo(0, 0));
  await win.evaluate((window) => window.close());
  fixture.github.publish("acme/tools", {
    files: { ...revisedPdfToolsFiles, guide: "new" },
  });
  await app.evaluate(() => {
    const now = Date.now() + 61_000;
    Date.now = () => now;
  });

  function selectTrayItem(label: string) {
    return app.evaluate(
      ({ app: desktop }, item) => desktop.emit("test-tray-menu", item),
      label
    );
  }

  await selectTrayItem("Check for Skill Updates");
  await expect
    .poll(() =>
      app.evaluate(({ app: desktop }) =>
        desktop.listenerCount("test-activate-notification")
      )
    )
    .toBe(1);
  expect(await visible()).toBe(false);
  await app.evaluate(({ app: desktop }) =>
    desktop.emit("test-activate-notification")
  );
  await expect.poll(visible).toBe(true);
  await expect(
    restored.getByRole("button", { name: "Update pdf-tools" })
  ).toBeVisible();
  await expect(restored.getByText("1 update available.")).toHaveCount(0);

  for (const [name, heading] of [
    ["Settings", "Settings"],
    ["Library", "All Skills"],
    ["Updates", "Updates"],
  ] as const) {
    await win.evaluate((window) => window.close());
    await expect.poll(visible).toBe(false);
    await selectTrayItem(name);
    await expect.poll(visible).toBe(true);
    await expect(
      restored.getByRole("heading", { level: 1, name: heading })
    ).toBeFocused();
  }

  expect(app.windows()).toHaveLength(1);
  await selectTrayItem("Settings");
  await waitForFontsAndFrame(restored);
  const position = await main.evaluate((region) => {
    region.scrollTo(0, region.scrollHeight);

    return region.scrollTop;
  });
  expect(position).toBeGreaterThan(0);
  await selectTrayItem("Library");
  await expect(
    restored.getByRole("heading", { level: 1, name: "All Skills" })
  ).toBeFocused();
  await selectTrayItem("Settings");
  await expect(
    restored.getByRole("heading", { level: 1, name: "Settings" })
  ).toBeVisible();
  await expect(main).toHaveJSProperty("scrollTop", position);
  await expect(main).toBeFocused();
  // A queued install would normally prompt on close. Explicit exit must not.
  await restored.evaluate(() =>
    window.addEventListener("beforeunload", (event) => event.preventDefault())
  );
  const closed = app.waitForEvent("close");
  await selectTrayItem("Exit Loadout");
  await closed;
  // A stale Windows Run entry cannot opt a damaged profile back in.
  await writeFile(join(fixture.userDataDir, "window-settings.json"), "{");
  const before = fixture.github.branchRequests.length;
  await relaunch("--loadout-sign-in");
  expect(fixture.github.branchRequests).toHaveLength(before);
});
