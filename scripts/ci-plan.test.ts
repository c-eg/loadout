import { expect, it } from "vitest";
import { ciPlan } from "./ci-plan";

it("only runs formatting when every changed file is documentation", () => {
  expect(
    ciPlan(["README.md", ".github/readme/image.png", "docs/adr/example.md"])
      .suites
  ).toEqual(["format"]);
  for (const paths of [
    [],
    ["docs/file.md", "src/core/example.ts"],
    ["src/core/file\nREADME.md"],
  ]) {
    expect(ciPlan(paths).suites).toEqual(["check", "smoke"]);
  }
});

it.each([
  "src/renderer/src/App.vue",
  "src/preload/index.ts",
  "src/shared/loadout-bridge.ts",
  "e2e/loadout-ui.ts",
  "pnpm-lock.yaml",
])("keeps both accessibility and Chromium coverage for %s", (file) => {
  expect(ciPlan([file])).toEqual({
    suites: ["check", "smoke", "accessibility", "renderer"],
    windows: false,
    linux: false,
  });
});

it("verifies installers on affected platforms only", () => {
  expect(ciPlan(["scripts/Setup.cs"])).toMatchObject({
    windows: true,
    linux: false,
  });
  expect(ciPlan(["scripts/AppRun"])).toMatchObject({
    windows: false,
    linux: true,
  });
  for (const file of [
    "electron-builder.ts",
    ".github/workflows/package.yml",
    "src/shared/app-identity.ts",
  ])
    expect(ciPlan([file])).toMatchObject({
      windows: true,
      linux: true,
    });
});

it("runs all app tests on demand without starting a second packaging job", () => {
  expect(ciPlan()).toEqual({
    suites: ["check", "regression", "renderer"],
    windows: false,
    linux: false,
  });
});
