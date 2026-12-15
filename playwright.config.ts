import { availableParallelism } from "node:os";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  timeout: 60_000,
  workers: process.env.CI ? availableParallelism() : 4,
  // The list reporter never prints git metadata; skipping capture avoids a
  // 3s `git fetch` timeout when CI checks out with `persist-credentials: false`.
  captureGitInfo: { commit: false, diff: false },
  reporter: "list",
});
