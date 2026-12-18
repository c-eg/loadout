import type { Configuration } from "electron-builder";
import { appId } from "./src/shared/app-identity";

const productName = "Loadout";

export default {
  appId,
  productName,
  extraMetadata: { productName, desktopName: `${appId}.desktop` },
  files: ["out/**/*"],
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
    signExecutable: false,
  },
  nsis: {
    artifactName: "${productName}-${version}-Windows-${arch}.${ext}",
    oneClick: true,
    perMachine: false,
    packElevateHelper: false,
    createStartMenuShortcut: true,
    createDesktopShortcut: false,
    runAfterFinish: false,
    // NSIS targets %APPDATA%\loadout, the earlier source-run profile (ADR-0010).
    deleteAppDataOnUninstall: false,
  },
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
    executableName: "loadout",
    category: "Development",
    syncDesktopName: true,
    desktop: { entry: { StartupNotify: "true" } },
  },
} satisfies Configuration;
