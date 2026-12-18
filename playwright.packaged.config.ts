import { defineConfig } from "@playwright/test";
import config from "./playwright.config";

export default defineConfig(config, {
  use: { trace: process.env.GITHUB_ACTIONS ? "retain-on-failure" : "off" },
  testMatch: process.env.LOADOUT_PREVIOUS_APPIMAGE
    ? ["**/packaged.ts", "**/appimage.ts"]
    : "**/packaged.ts",
});
