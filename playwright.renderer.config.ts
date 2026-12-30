import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.browser.ts",
  reporter: "list",
  use: {
    viewport: { width: 960, height: 700 },
    trace: process.env.GITHUB_ACTIONS ? "retain-on-failure" : "off",
  },
});
