import { availableParallelism } from "node:os";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Vitest defaults to `cpus - 1`, which serializes the entire suite to 1
    // worker on 2-vCPU CI runners; match `availableParallelism()` without
    // oversubscribing the runner (which increases Windows NTFS contention).
    maxWorkers: process.env.CI ? availableParallelism() : undefined,
    projects: [
      {
        test: {
          name: "core",
          environment: "node",
          include: ["src/core/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "main",
          environment: "node",
          include: ["src/main/**/*.test.ts"],
        },
      },
      {
        plugins: [vue()],
        test: {
          name: "renderer",
          environment: "jsdom",
          // Renderer tests inject dependencies through `renderLoadout` and use
          // no `vi.mock` module overrides, so workers can safely reuse jsdom.
          isolate: false,
          include: ["src/renderer/**/*.test.ts"],
          setupFiles: ["./vitest.setup.renderer.ts"],
        },
      },
    ],
  },
});
