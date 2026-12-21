import { hash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { runHidden } from "./hidden-process.ts";

const tag = `v${pkg.version}`;
const ref = `refs/tags/${tag}`;
type GitHub = (args: string[]) => Promise<string>;

async function verifyTag(sha: string, gh: GitHub) {
  const current = await gh([
    "api",
    `repos/{owner}/{repo}/commits/tags/${tag}`,
    "--jq",
    ".sha",
  ]);
  if (current !== sha) throw new Error(`${tag} does not point to ${sha}.`);
}

// Run both before the long builds and immediately before creating anything.
// Allow a retry after a successful tag creation but an interrupted draft.
export async function checkCandidate(sha: string, gh: GitHub) {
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
  const refs = await gh([
    "api",
    `repos/{owner}/{repo}/git/matching-refs/tags/${tag}`,
    "--jq",
    ".[].ref",
  ]);
  const tagged = refs.split("\n").includes(ref);
  if (tagged) await verifyTag(sha, gh);
  return tagged;
}

export async function draftRelease(
  { sha, includeLinux }: { sha: string; includeLinux: boolean },
  packageResult: string,
  downloads: string,
  gh: GitHub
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
  const tagged = await checkCandidate(sha, gh);
  if (!tagged) {
    await gh([
      "api",
      "repos/{owner}/{repo}/git/refs",
      "--method",
      "POST",
      "-f",
      `ref=${ref}`,
      "-f",
      `sha=${sha}`,
    ]);
    await verifyTag(sha, gh);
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

const githubCLI: GitHub = async (args) =>
  (await runHidden("gh", args, 5 * 60_000)).stdout.trim();

if (import.meta.main) {
  const { GITHUB_SHA: sha, INCLUDE_LINUX, PACKAGE_RESULT } = process.env;
  if (!sha || process.env.GITHUB_REF !== "refs/heads/main")
    throw new Error("Prepare releases on main.");
  if (process.argv[2] === "plan") {
    await checkCandidate(sha, githubCLI);
    console.log(`Preparing ${tag} at ${sha}.`);
  } else if (process.argv[2] === "draft") {
    if (INCLUDE_LINUX !== "true" && INCLUDE_LINUX !== "false")
      throw new Error("Missing platform selection.");
    const url = await draftRelease(
      { sha, includeLinux: INCLUDE_LINUX === "true" },
      PACKAGE_RESULT ?? "",
      "downloads",
      githubCLI
    );
    console.log(url);
  } else {
    throw new Error("Expected plan or draft.");
  }
}
