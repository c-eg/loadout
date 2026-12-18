import { defineConfig } from "@playwright/test";
import config from "./playwright.packaged.config";

export default defineConfig(config, {
  testMatch: "**/windows-installer.ts",
  timeout: 600_000,
});
