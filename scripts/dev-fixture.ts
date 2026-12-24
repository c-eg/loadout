import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isolatedElectronEnvironment } from "../e2e/isolated-environment";
import {
  currentHostEnvironment,
  hostPaths,
  type HostEnvironment,
} from "../src/core/host-environment";
import {
  createFolderLocationResolver,
  keysOverlap,
} from "../src/core/targets/real-folder-location";
import { resolveBuiltInTargets } from "../src/core/targets/target-snapshot";
import {
  startFakeGitHub,
  type FakeFile,
} from "../src/core/testing/fake-github";

// Everything any Loadout the developer runs keeps outside Skills Folders.
function profilesOf(host: HostEnvironment): string[] {
  const { platform, homeDir, env } = host;
  const paths = hostPaths(host);
  const parent = {
    win32: env.APPDATA ?? paths.join(homeDir, "AppData", "Roaming"),
    darwin: paths.join(homeDir, "Library", "Application Support"),
  }[platform as string];
  return [
    "Loadout Desktop",
    "Loadout Development",
    "Loadout Development Targets",
    "loadout",
  ].map((name) =>
    paths.join(
      parent ?? env.XDG_CONFIG_HOME ?? paths.join(homeDir, ".config"),
      name
    )
  );
}

// A folder that isn't there has none.
async function findLinksIn(folder: string): Promise<string[]> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  }).catch(() => []);
  return entries
    .filter((entry) => entry.isSymbolicLink())
    .map((entry) => join(entry.parentPath, entry.name));
}

// A launch with test data writes only inside its folder. So nothing in there
// may lead out, and none of the developer's own folders may lead in. Loadout's
// usual checks can't tell, because this launch has a home folder of its own.
export async function checkDevFixture(
  folder: string,
  host: HostEnvironment
): Promise<void> {
  const root = join(await realpath(dirname(folder)), basename(folder));
  if ((await lstat(root)).isSymbolicLink())
    throw new Error(`${root} is a link. Replace it with a folder.`);
  const [link] = await findLinksIn(root);
  if (link)
    throw new Error(
      `${link} is a link. Remove it, because test data can't lead to other folders.`
    );

  const locations = await createFolderLocationResolver(host);
  const { realKey } = await locations.resolve(root);
  const own = [
    ...resolveBuiltInTargets(host).map(({ paths }) => paths.skillsFolder),
    ...profilesOf(host),
  ];
  const links = await Promise.all(own.map(findLinksIn));
  for (const path of [...own, ...links.flat()])
    if (
      keysOverlap(
        (await locations.resolve(path)).realKey,
        realKey,
        locations.paths
      )
    )
      throw new Error(`${path} leads to the test data in ${root}.`);
}

// Starts a stand-in for GitHub in this process, and returns the environment to
// launch Loadout in.
export async function openDevFixture(
  folder: string
): Promise<Record<string, string>> {
  await checkDevFixture(folder, currentHostEnvironment());
  const env = isolatedElectronEnvironment(join(folder, "home"));
  // Targets are sandboxed like in any other development launch, and a window
  // opens unless this one was asked not to.
  delete env.LOADOUT_REAL_TARGETS;
  if (process.env.LOADOUT_HEADLESS === undefined) delete env.LOADOUT_HEADLESS;
  const github = await startFakeGitHub();
  // Replay commits in order, so installed revisions still resolve.
  const repositories = JSON.parse(
    await readFile(join(folder, "repositories.json"), "utf8")
  ) as { repository: string; files: Record<string, FakeFile> }[];
  for (const { repository, files } of repositories)
    github.publish(repository, { files });
  return {
    ...env,
    LOADOUT_GITHUB_API_URL: github.apiBaseUrl,
    LOADOUT_GITHUB_RAW_URL: github.rawBaseUrl,
    ELECTRON_ENTRY: join(import.meta.dirname, "dev-sandbox.mjs"),
  };
}
