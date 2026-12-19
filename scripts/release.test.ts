import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { createTempFolder } from "./capture-temp-root";
import { draftRelease, releasePlan } from "./release";

const tag = `v${pkg.version}`;
const sha = "a".repeat(40);
const windows = `Loadout-${pkg.version}-Windows-x64.exe`;
const linux = `Loadout-${pkg.version}-linux-x86_64.AppImage`;
let downloads: string;
const gh = vi.fn<(args: string[]) => Promise<string>>();

beforeEach(async () => {
  gh.mockReset().mockImplementation(async (args) =>
    args[1]?.includes("/commits/") ? sha : ""
  );
  const folder = await createTempFolder("loadout-release-");
  downloads = folder.path;
  return folder.remove;
});

async function addDownload(file: string) {
  const path = join(downloads, file);
  await writeFile(path, "abc");
  await writeFile(
    `${path}.sha256`,
    `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad *${file}\n`
  );
  return [path, `${path}.sha256`];
}

it.each([false, true])(
  "prepares one unpublished draft with only the selected downloads (Linux %s)",
  async (includeLinux) => {
    const installer = await addDownload(windows);
    const appImage = await addDownload(linux);
    const plan = releasePlan(tag, includeLinux ? tag : "", sha);
    await draftRelease(plan, "success", downloads, gh);
    expect(gh.mock.calls.filter(([args]) => args[0] === "release")).toEqual([
      [
        [
          "release",
          "create",
          tag,
          "--draft",
          "--verify-tag",
          "--generate-notes",
          ...installer,
          ...(includeLinux ? appImage : []),
        ],
      ],
    ]);
  }
);

it.each(["Windows", "Linux"])(
  "blocks a failed %s job even with uploaded files",
  async (platform) => {
    await addDownload(windows);
    if (platform === "Linux") await addDownload(linux);
    const plan = releasePlan(tag, platform === "Linux" ? tag : "", sha);
    await expect(draftRelease(plan, "failure", downloads, gh)).rejects.toThrow(
      "verification"
    );
    expect(gh).not.toHaveBeenCalled();
  }
);

it.each([windows, linux])(
  "requires %s and a matching checksum before drafting",
  async (file) => {
    const plan = releasePlan(tag, tag, sha);
    await addDownload(file === windows ? linux : windows);
    const draft = () => draftRelease(plan, "success", downloads, gh);
    const path = join(downloads, file);
    await expect(draft()).rejects.toThrow(file);
    await writeFile(path, "abc");
    await expect(draft()).rejects.toThrow(`${file}.sha256`);
    await addDownload(file);
    await writeFile(path, "changed");
    await expect(draft()).rejects.toThrow(file);
    expect(gh).not.toHaveBeenCalled();
  }
);

it.each([
  { reason: "tag moved", current: "b".repeat(40), error: "no longer points" },
  { reason: "draft exists", current: sha, error: "already exists" },
])(
  "leaves releases untouched on a rerun when the $reason",
  async ({ current, error }) => {
    await addDownload(windows);
    gh.mockImplementation(async (args) =>
      args[1]?.includes("/commits/") ? current : `v0.0.1\n${tag}\n`
    );
    const plan = releasePlan(tag, "", sha);
    await expect(draftRelease(plan, "success", downloads, gh)).rejects.toThrow(
      error
    );
    expect(gh).not.toHaveBeenCalledWith(expect.arrayContaining(["create"]));
  }
);

it("never silently falls back to Windows when the Linux selection is stale", () => {
  expect(() => releasePlan(tag, "true", sha)).toThrow("LOADOUT_LINUX_TAG");
});

it("rejects a different version before selecting any package jobs", () => {
  expect(() => releasePlan(`${tag}-other`, "", sha)).toThrow(
    `Expected tag ${tag} for package.json`
  );
});
