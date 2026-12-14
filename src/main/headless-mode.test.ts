import { describe, expect, it } from "vitest";
import { isHeadlessLaunch, isPlaywrightElectron } from "./headless-mode";

describe("headless launch detection", () => {
  it("always shows the window in packaged builds", () => {
    expect(
      isHeadlessLaunch({
        isPackaged: true,
        env: { LOADOUT_HEADLESS: "1" },
        isPlaywright: true,
      })
    ).toBe(false);
  });

  it("shows the window for normal unpackaged launches", () => {
    expect(
      isHeadlessLaunch({
        isPackaged: false,
        env: {},
        isPlaywright: false,
      })
    ).toBe(false);
  });

  it.each(["1", "true", " TRUE "])(
    "runs headless when LOADOUT_HEADLESS=%s",
    (value) => {
      expect(
        isHeadlessLaunch({
          isPackaged: false,
          env: { LOADOUT_HEADLESS: value },
          isPlaywright: false,
        })
      ).toBe(true);
    }
  );

  it("defaults to headless when launched by Playwright", () => {
    expect(
      isHeadlessLaunch({
        isPackaged: false,
        env: {},
        isPlaywright: true,
      })
    ).toBe(true);
  });

  it.each(["0", "false", " FALSE "])(
    "allows opting into a visible window under Playwright with LOADOUT_HEADLESS=%s",
    (value) => {
      expect(
        isHeadlessLaunch({
          isPackaged: false,
          env: { LOADOUT_HEADLESS: value },
          isPlaywright: true,
        })
      ).toBe(false);
    }
  );

  it("detects Playwright's Electron loader hook on the global object", () => {
    expect(isPlaywrightElectron({})).toBe(false);
    expect(isPlaywrightElectron({ ["__playwright_run"]: () => {} })).toBe(true);
  });
});
