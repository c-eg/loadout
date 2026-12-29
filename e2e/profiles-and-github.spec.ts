import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import pkg from "../package.json" with { type: "json" };
import { filesIn } from "../src/core/testing/folder-files";
import { gate } from "../src/core/testing/gate";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import {
  connectGitHubCli,
  findSkills,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  setTargetEnabled,
  skillsFolderOf,
} from "./loadout-ui";
import {
  expectConnected,
  expectEarlierCopyUnmanaged,
  expectFreshProfile,
  gitHubConnectionFile,
  seedEarlierProfile,
  withFakeGh,
} from "./profiles";
import { useElectronFixture } from "./electron-fixture";

const fixture = useElectronFixture();
const { launchLoadout } = fixture;

function launchPackagedProfile(
  env: Record<string, string>,
  preloads: string[] = []
) {
  return launchLoadout(
    env,
    [],
    [...preloads, "-r", join(import.meta.dirname, "packaged-profile.cjs")]
  );
}

test("@smoke guards close, reload and quit during a Skill install", async () => {
  fixture.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await findSkills(page, "acme/pdf-tools");
  await page.getByRole("checkbox", { name: "pdf-tools" }).check();
  const pending = gate();
  fixture.github.pauseResponsesUntil(pending.waiting);

  try {
    await page.getByRole("button", { name: "Add 1 Skill" }).click();
    const progress = page.getByRole("progressbar", {
      name: "Files downloaded for pdf-tools",
    });
    await expect(progress).toBeVisible();

    for (const action of ["close", "reload", "quit"]) {
      const prompt = await app.evaluate(
        ({ app: electronApp, BrowserWindow, dialog }, request) =>
          new Promise((resolve) => {
            const win = BrowserWindow.getAllWindows()[0]!;
            dialog.showMessageBoxSync = ((...args: unknown[]) => {
              resolve(args[1]);

              return 0;
            }) as typeof dialog.showMessageBoxSync;

            if (request === "reload") {
              win.webContents.reload();
            } else if (request === "quit") {
              electronApp.quit();
            } else {
              win.close();
            }
          }),
        action
      );
      expect(prompt).toMatchObject({
        buttons: ["Keep open", "Leave anyway"],
        defaultId: 0,
        cancelId: 0,
      });
      await expect(progress).toBeVisible();
    }
  } finally {
    pending.release();
  }

  await expect(libraryRow(page, "pdf-tools")).toBeVisible();
});

test("@smoke isolates development installs from an earlier profile and real Targets until explicitly opted in", async () => {
  const { env, oldProfile, original, realSkills, before, modified } =
    await seedEarlierProfile(fixture.sandbox, fixture.github);
  fixture.github.publish("acme/slides", { files: slidesFiles });

  const first = await launchLoadout(env);
  const window = await expectFreshProfile(first, fixture.userDataDir);
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await first.close();
  const sandboxSkills = join(
    fixture.sandbox.root,
    "Loadout Development Targets",
    "claude-code",
    "skills"
  );
  expect(await filesIn(join(sandboxSkills, "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
  expect(await filesIn(realSkills)).toEqual(before);

  const second = await launchLoadout({ ...env, LOADOUT_REAL_TARGETS: "1" });
  const optedIn = await second.firstWindow();
  await openLibrary(optedIn);
  await expect(libraryRow(optedIn, "pdf-tools")).toBeVisible();
  await setTargetEnabled(optedIn, "Claude Code", true);
  await installSkill(optedIn, "acme/slides", "slides");
  await second.close();
  expect(await filesIn(join(realSkills, "slides"))).toEqual(slidesFiles);
  expect(await filesIn(modified)).toEqual({
    ...pdfToolsFiles,
    ...pdfToolsLocalChange,
  });
  expect(await readdir(sandboxSkills)).toEqual(["pdf-tools"]);
  expect(await filesIn(oldProfile)).toEqual(original);
});

test("the packaged profile starts fresh and leaves earlier copies Unmanaged regardless of the development override", async () => {
  const { env, oldProfile, original, realSkills, before } =
    await seedEarlierProfile(fixture.sandbox, fixture.github);
  env.LOADOUT_REAL_TARGETS = "0";
  const development = await launchLoadout(env);
  const devWindow = await development.firstWindow();
  await setTargetEnabled(devWindow, "Claude Code", true);
  await installSkill(devWindow, "acme/pdf-tools", "pdf-tools");
  await development.close();

  const packaged = await launchPackagedProfile(env);
  const window = await expectFreshProfile(
    packaged,
    join(fixture.sandbox.root, "Loadout Desktop")
  );
  await setTargetEnabled(window, "Claude Code", true);
  expect(await skillsFolderOf(window, "Claude Code")).toBe(realSkills);
  await expectEarlierCopyUnmanaged(window);
  await openSettings(window);
  await window.getByRole("radio", { name: "Light" }).check();
  await expect(window.getByRole("radio", { name: "System" })).toBeEnabled();
  await packaged.close();

  const reopened = await launchPackagedProfile({
    ...env,
    LOADOUT_REAL_TARGETS: "1",
  });
  const restarted = await reopened.firstWindow();
  await openSettings(restarted);
  await expect(restarted.getByRole("radio", { name: "Light" })).toBeChecked();
  await expect(
    restarted.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
  expect(await skillsFolderOf(restarted, "Claude Code")).toBe(realSkills);
  await reopened.close();
  expect(await filesIn(realSkills)).toEqual(before);
  expect(await filesIn(oldProfile)).toEqual(original);
});

test("@smoke keeps a GitHub CLI connection across restarts without ever saving its token", async () => {
  const { gh, env } = await withFakeGh(
    fixture.sandbox,
    fixture.isolatedEnvironment()
  );
  delete env.LOADOUT_GITHUB_API_URL;
  delete env.LOADOUT_GITHUB_RAW_URL;
  env.LOADOUT_FIXTURE_GITHUB = fixture.github.origin;
  const launch = () =>
    launchPackagedProfile(env, [
      "-r",
      join(import.meta.dirname, "../scripts/github-fixture.cjs"),
    ]);
  const calls = async () =>
    (await gh.calls()).map(({ args }) => args.join(" "));
  const profile = join(fixture.sandbox.root, "Loadout Desktop");
  fixture.github.publish("acme/pdf-tools", {
    files: pdfToolsFiles,
    private: true,
  });

  const first = await launch();
  const page = await first.firstWindow();
  await openSettings(page);
  expect(await calls()).toEqual([]);
  await connectGitHubCli(page);
  await installSkill(page, "acme/pdf-tools", "pdf-tools");
  await first.close();
  expect(await calls()).toEqual([
    "--version",
    "auth token --hostname github.com",
    "--version",
    "auth token --hostname github.com --user octocat",
  ]);
  const saved = await filesIn(profile);
  expect(JSON.parse(saved[gitHubConnectionFile]!)).toEqual({
    login: "octocat",
  });
  expect(JSON.stringify(saved)).not.toContain("gho_");

  // GitHub CLI has replaced the token, and another account is active by now.
  fixture.github.rejectToken("gho_fixture");
  fixture.github.acceptToken("gho_rotated", "octocat");
  await gh.set({
    tokens: { octocat: "gho_rotated", work: "gho_work" },
    active: "work",
  });
  const second = await launch();
  const reopened = await second.firstWindow();
  await openSettings(reopened);
  await expectConnected(reopened);
  expect(
    await reopened.evaluate(() =>
      window.loadout.previewSource("acme/pdf-tools")
    )
  ).toMatchObject({ repository: "acme/pdf-tools" });
  expect((await calls()).at(-1)).toBe(
    "auth token --hostname github.com --user octocat"
  );
  await reopened.getByRole("button", { name: "Disconnect" }).click();
  await expect(
    reopened.getByRole("button", { name: "Connect GitHub CLI" })
  ).toBeVisible();
  await openLibrary(reopened);
  await expect(libraryRow(reopened, "pdf-tools")).toBeVisible();
  await second.close();
  expect(await readdir(profile)).not.toContain(gitHubConnectionFile);
  expect((await calls()).some((call) => /login|logout/.test(call))).toBe(false);
});

test("keeps development endpoint overrides anonymous and shows the Loadout version", async () => {
  const window = await (await launchLoadout()).firstWindow();
  await openSettings(window);
  const github = window.getByRole("region", { name: "GitHub" });
  await expect(github).toContainText("uses test data in place of GitHub");
  await expect(github.getByRole("button")).toHaveCount(0);
  await expect(
    window.getByText(`Loadout ${pkg.version}`, { exact: true })
  ).toBeVisible();
});
