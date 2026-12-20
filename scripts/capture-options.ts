import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  defaultWindowWidth,
  defaultWindowHeight,
  minWindowWidth,
  minWindowHeight,
} from "../src/shared/window-chrome.ts";

export const usage = `node scripts/capture-screenshots.mjs [options]
  --out <dir>                Output directory (default: temporary directory)
  --temp-root <dir>          Parent for the sample home and profile, kept
                              short to show full paths (example: C:\\lt)
  --width <integer>          Window width (default ${defaultWindowWidth}, minimum ${minWindowWidth})
  --height <integer>         Window height (default ${defaultWindowHeight}, minimum ${minWindowHeight})
  --zoom <percent>           Page zoom from 25 to 500 (example: 150)
  --scale-factor <number>    Display scale (default 1, example: 1.5)
  --theme light|dark         Appearance (default: system)
  --github-account unavailable|signed-out|signed-in
                              Include Settings with a local fake account
  --native-window            Capture Windows controls, viewport only
  --full-target-paths        Fail if an AI tool’s Skills Folder path is cut off
  --help                     Show usage`;

interface CaptureOptions {
  width?: number;
  height?: number;
  scaleFactor?: number;
  zoom?: number;
  theme?: string;
  githubAccount?: string;
  fakeGitHub?: boolean;
}

function dimension(name: string, value: number, minimum: number) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${name} must be an integer of at least ${minimum}.`);
  }
  return value;
}

export function captureOptions({
  width = defaultWindowWidth,
  height = defaultWindowHeight,
  scaleFactor = 1,
  zoom,
  theme,
  fakeGitHub,
  githubAccount = fakeGitHub ? "unavailable" : undefined,
}: CaptureOptions) {
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 0) {
    throw new Error("Use a positive scale factor, such as 1.5 for 150%.");
  }
  if (
    zoom !== undefined &&
    (!Number.isFinite(zoom) || zoom < 25 || zoom > 500)
  ) {
    throw new Error("Use a zoom percentage from 25 to 500.");
  }
  if (theme !== undefined && theme !== "light" && theme !== "dark") {
    throw new Error("Use light or dark for the theme.");
  }
  if (
    githubAccount !== undefined &&
    githubAccount !== "unavailable" &&
    githubAccount !== "signed-out" &&
    githubAccount !== "signed-in"
  ) {
    throw new Error(
      "Use unavailable, signed-out or signed-in for the GitHub account."
    );
  }
  return {
    width: dimension("Width", width, minWindowWidth),
    height: dimension("Height", height, minWindowHeight),
    scaleFactor,
    zoom,
    theme,
    githubAccount,
  };
}

function numeric(flag: string, value: string | undefined, integer = false) {
  if (value === undefined) return undefined;
  const pattern = integer ? /^\d+$/ : /^(?:\d+\.?\d*|\.\d+)$/;
  if (!pattern.test(value))
    throw new Error(`Invalid --${flag} value "${value}".`);
  return Number(value);
}

export function parseCliArgs(args: string[]) {
  if (args.includes("--help")) return { help: true } as const;
  const { values } = parseArgs({
    args,
    options: {
      out: { type: "string" },
      width: { type: "string" },
      height: { type: "string" },
      "scale-factor": { type: "string" },
      zoom: { type: "string" },
      theme: { type: "string" },
      "github-account": { type: "string" },
      "native-window": { type: "boolean", default: false },
      "temp-root": { type: "string" },
      "full-target-paths": { type: "boolean", default: false },
    },
  });
  if (values.out?.trim() === "")
    throw new Error("Supply a directory for --out.");
  if (values["temp-root"]?.trim() === "")
    throw new Error("Supply a directory for --temp-root.");
  return {
    help: false as const,
    outDir: values.out && resolve(values.out),
    tempRoot: values["temp-root"] && resolve(values["temp-root"]),
    nativeWindow: values["native-window"],
    fullTargetPaths: values["full-target-paths"],
    ...captureOptions({
      width: numeric("width", values.width, true),
      height: numeric("height", values.height, true),
      scaleFactor: numeric("scale-factor", values["scale-factor"]),
      zoom: numeric("zoom", values.zoom),
      theme: values.theme,
      githubAccount: values["github-account"],
    }),
  };
}
