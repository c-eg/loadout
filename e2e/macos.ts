import { execFileSync } from "node:child_process";
import { mkdir, readlink, rename, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import metadata from "../package.json" with { type: "json" };
import { removePath } from "../src/core/testing/folder-files";
import { appId } from "../src/shared/app-identity";
import { createElectronSandbox } from "./electron";
import { expectPackagedLoadout } from "./packaged-smoke";
import { prepareUpgrade } from "./packaged-upgrade";

async function installImage(root: string, output: string, release: string) {
  const image = resolve(output, `Loadout-${release}-macOS-universal.dmg`);
  const volume = join(root, "volume");
  const applications = join(root, "Applications");
  await mkdir(applications, { recursive: true });
  const app = join(applications, "Loadout.app");
  execFileSync("hdiutil", [
    "attach",
    "-readonly",
    "-nobrowse",
    "-noautoopen",
    "-mountpoint",
    volume,
    image,
  ]);
  try {
    expect(await readlink(join(volume, "Applications"))).toBe("/Applications");
    execFileSync("ditto", [join(volume, "Loadout.app"), app]);
  } finally {
    execFileSync("hdiutil", ["detach", volume]);
  }

  const contents = join(app, "Contents");
  const info = (key: string) =>
    execFileSync(
      "plutil",
      ["-extract", key, "raw", "-o", "-", join(contents, "Info.plist")],
      { encoding: "utf8" }
    ).trim();
  expect(info("CFBundleIdentifier")).toBe(appId);
  expect(info("CFBundleShortVersionString")).toBe(release);
  const icon = join(contents, "Resources", info("CFBundleIconFile"));
  expect((await stat(icon)).size).toBeGreaterThan(0);
  const executable = join(contents, "MacOS", "Loadout");
  for (const binary of [
    executable,
    join(
      contents,
      "Frameworks/Electron Framework.framework/Electron Framework"
    ),
  ]) {
    execFileSync("lipo", [binary, "-verify_arch", "arm64", "x86_64"]);
  }
  execFileSync("codesign", ["--verify", "--deep", "--strict", app]);
  return { app, executable };
}

test("upgrades and reinstalls universal Loadout from disk images", async () => {
  if (process.platform !== "darwin") {
    throw new Error("Run the disk image checks on an isolated macOS desktop.");
  }
  test.setTimeout(600_000);
  const sandbox = await createElectronSandbox();
  const home = sandbox.homeDir;
  try {
    const baseline = "0.0.0";
    expect(metadata.version).not.toBe(baseline);
    const output = join(sandbox.root, "upgrade-from");
    execFileSync(
      "pnpm",
      [
        "package:mac",
        `--config.extraMetadata.version=${baseline}`,
        `--config.directories.output=${output}`,
      ],
      { stdio: "inherit" }
    );
    const { app, executable } = await installImage(home, output, baseline);
    let expectedVersion = baseline;
    const expectPreserved = await prepareUpgrade(sandbox, async (env) => {
      const instance = await sandbox.launch({
        executablePath: executable,
        env,
      });
      expect(
        await instance.evaluate(({ app: application }) =>
          application.getVersion()
        )
      ).toBe(expectedVersion);
      return instance;
    });
    await expectPreserved();

    // Finder replaces the entire bundle. Never merge the two versions with ditto.
    await rename(app, join(home, "previous.app"));
    expectedVersion = metadata.version;
    await installImage(home, "dist", metadata.version);
    await expectPreserved();
    await expectPackagedLoadout(executable);

    await removePath(app);
    await installImage(home, "dist", metadata.version);
    await expectPreserved();
  } finally {
    await sandbox.close();
  }
});
