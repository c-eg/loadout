import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, type BrowserWindowConstructorOptions } from "electron";
import {
  defaultWindowHeight,
  defaultWindowWidth,
  minWindowHeight,
  minWindowWidth,
} from "../shared/window-chrome";
import { windowIconFileName } from "./window-icon";

export const windowIcon = join(import.meta.dirname, windowIconFileName);

function parseWindowDimension(
  value: string | undefined,
  fallback: number,
  minimum: number
): number {
  if (!value || !/^\d+$/.test(value)) {
    return fallback;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : fallback;
}

function initialWindowSize(): { width: number; height: number } {
  if (app.isPackaged) {
    return { width: defaultWindowWidth, height: defaultWindowHeight };
  }

  return {
    width: parseWindowDimension(
      process.env.LOADOUT_WINDOW_WIDTH,
      defaultWindowWidth,
      minWindowWidth
    ),
    height: parseWindowDimension(
      process.env.LOADOUT_WINDOW_HEIGHT,
      defaultWindowHeight,
      minWindowHeight
    ),
  };
}

export function mainWindowOptions(
  headless: boolean
): BrowserWindowConstructorOptions {
  return {
    title: "Loadout",
    icon: windowIcon,
    ...initialWindowSize(),
    minWidth: minWindowWidth,
    minHeight: minWindowHeight,
    show: false,
    ...(headless && {
      skipTaskbar: true,
      focusable: false,
    }),
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      ...(headless && {
        offscreen: true,
        backgroundThrottling: false,
      }),
    },
  };
}

export function rendererLocation(): string {
  const devServerUrl = process.env.ELECTRON_RENDERER_URL;

  if (!app.isPackaged && devServerUrl) {
    const url = new URL(devServerUrl);

    if (
      ["http:", "https:"].includes(url.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) {
      return url.href;
    }

    throw new Error("The Loadout development server must run locally.");
  }

  return pathToFileURL(join(import.meta.dirname, "../renderer/index.html"))
    .href;
}
