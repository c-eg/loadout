import { describe, expect, it } from "vitest";
import { isHeadlessLaunch, isPlaywrightElectron } from "./headless-mode";

describe("headless launch detection", () => {
  it("always shows the window in packaged builds", () => {
    expect(
      isHeadlessLaunch({
        isPackaged: true,
        env: { LOADOUT_HEADLESS: "1", CI: "true", CLAUDECODE: "1" },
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

  it.each([
    ["CI", "true"],
    ["ANTIGRAVITY_AGENT", "1"],
    ["CLAUDECODE", "1"],
    ["CODEX_CI", "1"],
    ["CODEX_THREAD_ID", "thread-123"],
  ])("defaults to headless in automated shells when %s=%s", (name, value) => {
    expect(
      isHeadlessLaunch({
        isPackaged: false,
        env: { [name]: value },
        isPlaywright: false,
      })
    ).toBe(true);
  });

  it.each(["", "0", "false", " FALSE "])(
    "ignores falsy automated-shell flags like CI=%s",
    (value) => {
      expect(
        isHeadlessLaunch({
          isPackaged: false,
          env: { CI: value, CLAUDECODE: value },
          isPlaywright: false,
        })
      ).toBe(false);
    }
  );

  it.each(["0", "false", " FALSE "])(
    "allows opting into a visible window under Playwright or agent shells with LOADOUT_HEADLESS=%s",
    (value) => {
      expect(
        isHeadlessLaunch({
          isPackaged: false,
          env: { LOADOUT_HEADLESS: value, CLAUDECODE: "1", CI: "true" },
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
