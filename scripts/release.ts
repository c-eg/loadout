import { hash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { runHidden } from "./hidden-process.ts";

export function releasePlan(tag: string, linuxTag: string, sha: string) {
  if (tag !== `v${pkg.version}`) {
    throw new Error(
      `Expected tag v${pkg.version} for package.json, received ${tag}. Check the version and tag the matching commit.`
    );
  }
  if (linuxTag && linuxTag !== tag) {
    throw new Error(
      `Set LOADOUT_LINUX_TAG to ${tag} for a tested Linux candidate or remove it for Windows only.`
    );
  }
  return { tag, includeLinux: linuxTag === tag, sha };
}

export async function draftRelease(
  { tag, includeLinux, sha }: ReturnType<typeof releasePlan>,
  packageResult: string,
  downloads: string,
  gh: (args: string[]) => Promise<string>
) {
  if (packageResult !== "success") {
    throw new Error(
      "Download verification did not succeed for all selected platforms."
    );
  }
  const files = [`Loadout-${pkg.version}-Windows-x64.exe`];
  if (includeLinux) files.push(`Loadout-${pkg.version}-linux-x86_64.AppImage`);
  const assets: string[] = [];
  for (const file of files) {
    const path = join(downloads, file);
    const digest = hash("sha256", await readFile(path));
    const checksum = await readFile(`${path}.sha256`, "utf8");
    // package.yml writes one sha256sum --binary entry per download.
    if (checksum.trimEnd() !== `${digest} *${file}`) {
      throw new Error(`Checksum does not match ${file}.`);
    }
    assets.push(path, `${path}.sha256`);
  }
  const current = await gh([
    "api",
    `repos/{owner}/{repo}/commits/tags/${tag}`,
    "--jq",
    ".sha",
  ]);
  if (current !== sha) throw new Error(`${tag} no longer points to ${sha}.`);
  const releases = await gh([
    "api",
    "repos/{owner}/{repo}/releases",
    "--paginate",
    "--jq",
    ".[].tag_name",
  ]);
  if (releases.split("\n").includes(tag)) {
    throw new Error(
      `A release or draft already exists for ${tag}. Review it in GitHub Releases.`
    );
  }
  return gh([
    "release",
    "create",
    tag,
    "--draft",
    "--verify-tag",
    "--generate-notes",
    ...assets,
  ]);
}

if (import.meta.main) {
  const env = process.env;
  if (process.argv[2] === "plan") {
    const plan = releasePlan(
      env.GITHUB_REF_NAME!,
      env.LOADOUT_LINUX_TAG ?? "",
      env.GITHUB_SHA!
    );
    console.log(`plan=${JSON.stringify(plan)}`);
  } else if (process.argv[2] === "draft") {
    const url = await draftRelease(
      JSON.parse(env.RELEASE_PLAN!),
      env.PACKAGE_RESULT!,
      "downloads",
      async (args) => (await runHidden("gh", args, 5 * 60_000)).stdout.trim()
    );
    console.log(url);
  } else {
    throw new Error("Expected plan or draft.");
  }
}
