// How each desktop platform fits its native window controls into Loadout's
// top bar: traffic lights on the left on macOS, an overlay on the right
// elsewhere.
export type DesktopPlatform = "darwin" | "win32" | "linux";

export function desktopPlatform(platform: string): DesktopPlatform {
  return platform === "darwin" || platform === "win32" ? platform : "linux";
}

// In CSS pixels, so the native controls grow with the page's zoom.
export const topBarHeight = 44;
