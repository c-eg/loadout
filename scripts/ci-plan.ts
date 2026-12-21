import { readFileSync } from "node:fs";
import { posix } from "node:path";

function matches(path: string, patterns: string[]) {
  return patterns.some((pattern) => posix.matchesGlob(path, pattern));
}

export function ciPlan(paths?: string[]) {
  // Manual runs and release preparation cover every regression suite.
  if (!paths)
    return {
      suites: ["check", "regression", "renderer"],
      windows: false,
      linux: false,
    };

  const docs = ["docs/**", ".github/readme/**", "{AGENTS,GLOSSARY,README}.md"];
  if (paths.length && paths.every((path) => matches(path, docs))) {
    return { suites: ["format"], windows: false, linux: false };
  }

  const touches = (...patterns: string[]) =>
    paths.some((path) => matches(path, patterns));
  const ui = touches(
    "src/{renderer,shared,preload,main}/**",
    "e2e/**",
    "scripts/capture-*",
    "electron.vite.config.ts",
    "playwright*.config.ts",
    "package.json",
    "pnpm-lock.yaml",
    ".github/workflows/ci.yml",
    "scripts/ci-plan.ts"
  );
  const packaging = touches(
    "electron-builder.ts",
    ".github/workflows/{package,release}.yml",
    "e2e/{packaged,packaged-smoke,profiles,electron}.ts",
    "playwright.packaged.config.ts",
    "src/shared/app-identity.ts",
    "src/renderer/src/fold.svg",
    "scripts/window-icon.ts"
  );
  return {
    suites: ui
      ? ["check", "smoke", "accessibility", "renderer"]
      : ["check", "smoke"],
    windows:
      packaging ||
      touches(
        "scripts/{Setup,installer,build-windows,print-window}.*",
        "e2e/{windows-*,start-loadout.ps1}",
        "playwright.windows.config.ts"
      ),
    linux:
      packaging ||
      touches("scripts/{AppRun,test-appimage.sh}", "e2e/appimage.ts"),
  };
}

if (import.meta.main) {
  // Git's NUL delimiter preserves spaces and newlines in filenames.
  const paths =
    process.env.GITHUB_EVENT_NAME === "pull_request"
      ? readFileSync(0, "utf8").split("\0").filter(Boolean)
      : undefined;
  console.log(`plan=${JSON.stringify(ciPlan(paths))}`);
}
