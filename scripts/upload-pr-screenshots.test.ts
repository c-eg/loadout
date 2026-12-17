import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { uploadScreenshots } from "./upload-pr-screenshots";

const screenshot = resolve(".github/readme/hero-light.png");
const asset =
  "https://github.com/user-attachments/assets/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("PR screenshot uploads", () => {
  it("checks the whole batch before uploading anything", async () => {
    const api = vi.fn<(args: string[]) => Promise<string>>();
    await expect(
      uploadScreenshots([screenshot, "README.md"], api, () => {})
    ).rejects.toThrow(/PNG/);
    expect(api).not.toHaveBeenCalled();
  });

  it("keeps earlier uploads usable when a later response has no GitHub attachment", async () => {
    const api = vi
      .fn<(args: string[]) => Promise<string>>()
      .mockResolvedValueOnce("1234")
      .mockResolvedValueOnce(asset)
      .mockResolvedValueOnce("null");
    const report = vi.fn<(name: string, url: string) => void>();
    await expect(
      uploadScreenshots(
        [screenshot, ".github/readme/hero-dark.png"],
        api,
        report
      )
    ).rejects.toThrow(/hero-dark.png/);
    expect(report.mock.calls).toEqual([["hero-light.png", asset]]);
  });

  it("returns the GitHub attachment URL for an explicitly selected PNG", async () => {
    const api = vi
      .fn<(args: string[]) => Promise<string>>()
      .mockResolvedValueOnce("1234")
      .mockResolvedValueOnce(asset);
    const report = vi.fn<(name: string, url: string) => void>();
    await uploadScreenshots([screenshot], api, report);
    expect(api).toHaveBeenCalledWith(
      expect.arrayContaining([
        "https://uploads.github.com/user-attachments/assets?content_type=image%2Fpng&name=hero-light.png&repository_id=1234",
        "--input",
        screenshot,
      ])
    );
    expect(report).toHaveBeenCalledWith("hero-light.png", asset);
  });
});
