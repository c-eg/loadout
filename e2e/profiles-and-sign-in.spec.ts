import { readdir, readFile } from "node:fs/promises";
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
  findSkills,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  setTargetEnabled,
  skillsFolderOf,
} from "./loadout-ui";
import {
  expectEarlierCopyUnmanaged,
  expectFreshProfile,
  seedEarlierProfile,
  signInWithFixture,
} from "./profiles";
import { useElectronFixture } from "./electron-fixture";

const fixture = useElectronFixture();
const { isolatedEnvironment, launchLoadout } = fixture;

function launchPackagedProfile(env: Record<string, string>) {
  return launchLoadout(
    env,
    [],
    ["-r", join(import.meta.dirname, "packaged-profile.cjs")]
  );
}

function signInEnvironment() {
  const env = isolatedEnvironment();
  delete env.LOADOUT_GITHUB_API_URL;
  delete env.LOADOUT_GITHUB_RAW_URL;
  return env;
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
            if (request === "reload") win.webContents.reload();
            else if (request === "quit") electronApp.quit();
            else win.close();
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

test("refuses Linux basic_text storage before requesting a GitHub code", async () => {
  test.skip(process.platform !== "linux", "Linux password store selection");
  const app = await launchLoadout(signInEnvironment(), [
    "--password-store=basic",
  ]);
  await app.evaluate(() => {
    globalThis.fetch = async () => {
      throw new Error("Unexpected request");
    };
  });
  const window = await app.firstWindow();
  await openSettings(window);
  await window.getByRole("button", { name: "Sign in with GitHub" }).click();
  await expect(window.getByRole("dialog").getByRole("alert")).toContainText(
    "Secure storage is unavailable"
  );
  await expect(
    readFile(join(fixture.userDataDir, "github.enc"))
  ).rejects.toMatchObject({ code: "ENOENT" });
});

test("@smoke protects a GitHub sign-in with Windows safeStorage across restarts and clears it on sign-out", async () => {
  test.skip(
    process.platform !== "win32",
    "Exercises DPAPI without unlocking a desktop keychain."
  );
  const app = await launchPackagedProfile(signInEnvironment());
  await signInWithFixture(app);
  const path = join(fixture.sandbox.root, "Loadout Desktop", "github.enc");
  const encrypted = await readFile(path);
  expect(encrypted.includes("ghu_windowsfixture")).toBe(false);
  expect(encrypted.includes("ghr_windowsfixture")).toBe(false);
  await app.close();
  const restarted = await launchPackagedProfile(signInEnvironment());
  await restarted.evaluate(() => {
    const tomorrow = Date.now() + 86400000;
    Date.now = () => tomorrow;
    globalThis.fetch = async (url, init) => {
      if (
        url === "https://github.com/login/oauth/access_token" &&
        new URLSearchParams(String(init?.body)).get("refresh_token") ===
          "ghr_windowsfixture"
      ) {
        return Response.json({
          access_token: "ghu_renewed",
          token_type: "bearer",
          scope: "",
          expires_in: 28800,
          refresh_token: "ghr_renewed",
          refresh_token_expires_in: 15897600,
        });
      }
      if (
        url === "https://api.github.com/repos/acme/missing" &&
        new Headers(init?.headers).get("authorization") === "Bearer ghu_renewed"
      )
        return new Response(null, { status: 404 });
      throw new Error("Unexpected request");
    };
  });
  const reopened = await restarted.firstWindow();
  await openSettings(reopened);
  await expect(reopened.getByText(/Signed in as @octocat/)).toBeVisible();
  await expect(
    reopened.evaluate(() => window.loadout.previewSource("acme/missing"))
  ).rejects.toThrow(/GitHub couldn't find/);
  expect(await readFile(path)).not.toEqual(encrypted);
  await reopened.getByRole("button", { name: "Sign out" }).click();
  await expect(
    reopened.getByRole("button", { name: "Sign in with GitHub" })
  ).toBeVisible();
  await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
});

test("keeps development endpoint overrides anonymous and shows the Loadout version", async () => {
  const window = await (await launchLoadout()).firstWindow();
  await openSettings(window);
  await expect(window.getByRole("alert")).toContainText("isn't configured");
  await expect(
    window.getByText(`Loadout ${pkg.version}`, { exact: true })
  ).toBeVisible();
});
