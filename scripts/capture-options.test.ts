import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { captureOptions, parseCliArgs } from "./capture-options";

describe("screenshot options", () => {
  it("shows help even alongside invalid capture options", () => {
    expect(parseCliArgs(["--unknown", "--zoom", "bad", "--help"])).toEqual({
      help: true,
    });
  });

  it("uses the app's default size and system appearance", () => {
    expect(parseCliArgs([])).toMatchObject({
      width: 960,
      height: 700,
      scaleFactor: 1,
      nativeWindow: false,
      theme: undefined,
      zoom: undefined,
      tempRoot: undefined,
      fullTargetPaths: false,
    });
  });

  it("keeps sample paths under a short temp root when asked", () => {
    expect(
      parseCliArgs(["--temp-root", "lt", "--full-target-paths"])
    ).toMatchObject({ tempRoot: resolve("lt"), fullTargetPaths: true });
    expect(() => parseCliArgs(["--temp-root= "])).toThrow(/--temp-root/);
  });

  it("keeps page zoom independent of native display scale", () => {
    expect(
      parseCliArgs([
        "--native-window",
        "--scale-factor",
        "1.5",
        "--zoom",
        "25",
        "--width",
        "640",
        "--height",
        "480",
        "--theme",
        "dark",
        "--github-account",
        "signed-out",
      ])
    ).toMatchObject({
      nativeWindow: true,
      scaleFactor: 1.5,
      zoom: 25,
      width: 640,
      height: 480,
      theme: "dark",
      githubAccount: "signed-out",
    });
  });

  it.each([
    "--width 640px",
    "--height 480.8",
    "--width 639",
    "--height 479",
    "--scale-factor 150%",
    "--scale-factor 1,5",
    "--scale-factor --native-window",
    "--scale-factor 0",
    "--zoom 501",
    "--zoom 24",
    "--theme purple",
    "--width",
    "--height --zoom 150",
    "--out --native-window",
    "--temp-root --full-target-paths",
    "--unknown",
    "--github-account real",
  ])("rejects %s", (input) => {
    expect(() => parseCliArgs(input.split(" "))).toThrow(
      /option|argument|invalid|width|height|scale factor|zoom|theme|github/i
    );
  });

  it("validates programmatic sessions too", () => {
    expect(captureOptions({ fakeGitHub: true }).githubAccount).toBe(
      "unavailable"
    );
    for (const options of [
      { width: NaN },
      { height: 600.2 },
      { zoom: Infinity },
      { scaleFactor: NaN },
      { theme: "blue" },
    ]) {
      expect(() => captureOptions(options)).toThrow(
        /width|height|zoom|scale factor|theme/i
      );
    }
  });
});
