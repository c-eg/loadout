import type { Configuration } from "electron-builder";
import { appId } from "./src/shared/app-identity";

const productName = "Loadout";

export default {
  appId,
  productName,
  extraMetadata: { productName, desktopName: `${appId}.desktop` },
  files: ["out/**/*", "!out/setup/**/*"],
  // electron-vite renders the Midnight Blue Fold. Builder converts it for each OS.
  icon: "out/main/loadout.png",
  // Leave the main-process inspector available for Playwright.
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    onlyLoadAppFromAsar: true,
  },
  win: {
    target: "nsis",
    // Discord shows any Loadout.exe as the 2014 game Loadout.
    executableName: "Loadout App",
    signExecutable: false,
  },
  nsis: {
    artifactName: "${productName}-${version}-Windows-${arch}.${ext}",
    oneClick: false,
    allowElevation: false,
    // Own both removal paths. The stock script can force termination and
    // honours --delete-app-data even with deleteAppDataOnUninstall off.
    script: "scripts/installer.nsi",
    installerHeader: "out/setup/header.bmp",
    installerSidebar: "out/setup/sidebar.bmp",
    perMachine: false,
    packElevateHelper: false,
    createStartMenuShortcut: true,
    createDesktopShortcut: false,
    runAfterFinish: true,
    // NSIS targets %APPDATA%\loadout, the earlier source-run profile (ADR-0010).
    deleteAppDataOnUninstall: false,
  },
  toolsets: { appimage: "1.0.3" },
  mac: {
    category: "public.app-category.developer-tools",
    identity: "-",
    notarize: false,
    async sign(options) {
      // Builder also treats "-" as a substring match on local certificates.
      // Force ad hoc signing even if it found a hyphenated publisher name.
      const { signAsync } = await import("@electron/osx-sign");
      await signAsync({
        ...options,
        identity: "-",
        identityValidation: false,
        preEmbedProvisioningProfile: false,
      });
    },
  },
  linux: {
    target: [{ target: "AppImage", arch: ["x64"] }],
    artifactName: "${productName}-${version}-linux-${arch}.${ext}",
    // Builder's generated AppRun adds --no-sandbox if its namespace probe fails.
    // Stage our launcher over it so Chromium can enforce its own sandbox.
    extraFiles: [{ from: "scripts/AppRun", to: "AppRun" }],
    executableName: "loadout",
    category: "Development",
    syncDesktopName: true,
    desktop: { entry: { StartupNotify: "true" } },
  },
} satisfies Configuration;
