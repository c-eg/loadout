import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";

export interface Profile {
  root: string;
  // Only set if this launch asked for another one.
  customRoot?: string;
  dataDir: string;
}

// Select the profile before Electron starts its session. The old source
// profile was "loadout", including on case-insensitive filesystems.
export function selectProfile(): Profile {
  const isCustom = !!app.commandLine.getSwitchValue("user-data-dir");
  const root = app.getPath(isCustom ? "userData" : "appData");
  const dataDir = join(
    root,
    app.isPackaged ? "Loadout Desktop" : "Loadout Development"
  );
  mkdirSync(dataDir, { recursive: true });
  app.setPath("userData", dataDir);
  app.setPath("sessionData", dataDir);

  return { root, dataDir, ...(isCustom && { customRoot: root }) };
}
