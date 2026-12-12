import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
} from "@playwright/test";

const mainEntry = join(import.meta.dirname, "..", "out", "main", "index.js");
const toolConfigOverrides = [
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "GEMINI_CLI_HOME",
  "OPENCODE_CONFIG_DIR",
  "XDG_CONFIG_HOME",
];

let sandboxDir: string;
let homeDir: string;
let userDataDir: string;
const launchedApps: ElectronApplication[] = [];

test.beforeEach(async () => {
  sandboxDir = await mkdtemp(join(tmpdir(), "loadout-e2e-"));
  homeDir = join(sandboxDir, "home");
  userDataDir = join(sandboxDir, "user-data");
  await mkdir(homeDir);
});

test.afterEach(async () => {
  await Promise.all(launchedApps.splice(0).map((app) => app.close()));
  await rm(sandboxDir, { recursive: true, force: true });
});

function isolatedEnvironment(): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined && !toolConfigOverrides.includes(entry[0])
  );
  return {
    ...Object.fromEntries(inherited),
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: join(homeDir, "AppData", "Roaming"),
  };
}

async function launchLoadout(): Promise<ElectronApplication> {
  const app = await electron.launch({
    args: [mainEntry, `--user-data-dir=${userDataDir}`],
    env: isolatedEnvironment(),
  });
  launchedApps.push(app);
  return app;
}

test("opens the main window and lists Targets detected by the Core Engine over IPC", async () => {
  await mkdir(join(homeDir, ".claude"));

  const window = await (await launchLoadout()).firstWindow();

  await expect(
    window.getByRole("heading", { name: "Targets", exact: true })
  ).toBeVisible();
  const detected = window.getByRole("region", {
    name: "Detected on this computer",
  });
  await expect(detected.getByText("Claude Code")).toBeVisible();
  await expect(
    detected.getByText(join(homeDir, ".claude", "skills"))
  ).toBeVisible();
});

test("keeps a Target enabled after the app restarts", async () => {
  await mkdir(join(homeDir, ".claude"));
  const firstRun = await launchLoadout();
  const firstWindow = await firstRun.firstWindow();

  const claudeSwitch = firstWindow.getByRole("switch", {
    name: "Enable Claude Code",
  });
  await expect(claudeSwitch).not.toBeChecked();
  await claudeSwitch.click();
  await expect(
    firstWindow.getByText("Claude Code is now enabled.")
  ).toBeVisible();
  await firstRun.close();
  const secondWindow = await (await launchLoadout()).firstWindow();

  await expect(
    secondWindow.getByRole("switch", { name: "Enable Claude Code" })
  ).toBeChecked();
});

test("adds a custom Target from the native folder picker and keeps it after the app restarts", async () => {
  const folder = join(sandboxDir, "my-tool", "skills");
  await mkdir(folder, { recursive: true });
  const firstRun = await launchLoadout();
  await firstRun.evaluate(({ dialog }, chosenFolder) => {
    dialog.showOpenDialog = () =>
      Promise.resolve({ canceled: false, filePaths: [chosenFolder] });
  }, folder);
  const firstWindow = await firstRun.firstWindow();

  await firstWindow.getByRole("button", { name: "Add Custom Target" }).click();
  await firstWindow.getByRole("textbox", { name: "Name" }).fill("My Tool");
  await firstWindow.getByRole("button", { name: "Save Target" }).click();
  await expect(
    firstWindow.getByText("My Tool was added and is enabled.")
  ).toBeVisible();
  await firstRun.close();
  const secondWindow = await (await launchLoadout()).firstWindow();

  const customTargets = secondWindow.getByRole("region", {
    name: "Custom Targets",
  });
  await expect(customTargets.getByText(folder)).toBeVisible();
  await expect(
    customTargets.getByRole("switch", { name: "Enable My Tool" })
  ).toBeChecked();
});
