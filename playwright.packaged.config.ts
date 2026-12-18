import { defineConfig } from "@playwright/test";
import config from "./playwright.config";

export default defineConfig(config, {
  testMatch: process.env.LOADOUT_PREVIOUS_APPIMAGE
    ? ["**/packaged.ts", "**/appimage.ts"]
    : "**/packaged.ts",
});
