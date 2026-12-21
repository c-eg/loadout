import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { createTempFolder } from "./capture-temp-root";
import { draftRelease, checkCandidate } from "./release";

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
    const plan = { sha, includeLinux };
    await draftRelease(plan, "success", downloads, gh);
    expect(gh.mock.calls.slice(-3)).toEqual([
      [
        [
          "api",
          "repos/{owner}/{repo}/git/refs",
          "--method",
          "POST",
          "-f",
          `ref=refs/tags/${tag}`,
          "-f",
          `sha=${sha}`,
        ],
      ],
      [["api", `repos/{owner}/{repo}/commits/tags/${tag}`, "--jq", ".sha"]],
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
    const plan = { sha, includeLinux: platform === "Linux" };
    await expect(draftRelease(plan, "failure", downloads, gh)).rejects.toThrow(
      "verification"
    );
    expect(gh).not.toHaveBeenCalled();
  }
);

it.each([windows, linux])(
  "requires %s and a matching checksum before drafting",
  async (file) => {
    const plan = { sha, includeLinux: true };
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

it("rejects a draft or published version before building or tagging", async () => {
  gh.mockResolvedValue("v0.0.1\n" + tag);
  await expect(checkCandidate(sha, gh)).rejects.toThrow("already exists");
  expect(gh).toHaveBeenCalledTimes(1);
});

it("does not move an existing tag or publish from a different commit", async () => {
  await addDownload(windows);
  gh.mockResolvedValueOnce("")
    .mockResolvedValueOnce("refs/tags/" + tag)
    .mockResolvedValueOnce("b".repeat(40));
  await expect(
    draftRelease({ sha, includeLinux: false }, "success", downloads, gh)
  ).rejects.toThrow("does not point");
  expect(gh.mock.calls.flat(2)).not.toContain("POST");
  expect(gh.mock.calls.flat(2)).not.toContain("create");
});

it("can resume after creating the tag on the same commit", async () => {
  await addDownload(windows);
  gh.mockResolvedValueOnce("")
    .mockResolvedValueOnce("refs/tags/" + tag)
    .mockResolvedValueOnce(sha);
  await draftRelease({ sha, includeLinux: false }, "success", downloads, gh);
  expect(gh.mock.calls.flat(2)).not.toContain("POST");
  expect(gh).toHaveBeenLastCalledWith(
    expect.arrayContaining(["release", "create", "--draft", "--verify-tag"])
  );
});

it("rechecks a newly created tag and never drafts if it moved", async () => {
  await addDownload(windows);
  gh.mockResolvedValueOnce("")
    .mockResolvedValueOnce("refs/tags/" + tag + "-rc.1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("b".repeat(40));
  await expect(
    draftRelease({ sha, includeLinux: false }, "success", downloads, gh)
  ).rejects.toThrow("does not point");
  expect(gh.mock.calls.flat(2)).toContain("POST");
  expect(gh.mock.calls.flat(2)).not.toContain("create");
});
