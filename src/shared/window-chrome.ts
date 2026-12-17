// How each desktop platform fits its native window controls into Loadout's
// top bar: traffic lights on the left on macOS, an overlay on the right
// elsewhere.
export type DesktopPlatform = "darwin" | "win32" | "linux";

export function desktopPlatform(platform: string): DesktopPlatform {
  return platform === "darwin" || platform === "win32" ? platform : "linux";
}

export const defaultWindowWidth = 960;
export const defaultWindowHeight = 700;
export const minWindowWidth = 640;
export const minWindowHeight = 480;

// CSS pixels. Page zoom scales the bar while native controls stay fixed.
export const topBarHeight = 44;
