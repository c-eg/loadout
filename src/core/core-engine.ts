import { join } from "node:path";
import { gitHubOrCliPage } from "../shared/github-cli";
import type { CoreEngine } from "./api";
import { createSkillDescriber } from "./engine/describe-skills";
import type { EngineContext } from "./engine/engine-context";
import { createInstallOperations } from "./engine/install-operations";
import { createOverviewOperations } from "./engine/overview-operations";
import { createShutdown } from "./engine/shutdown";
import { createSkillOperations } from "./engine/skill-operations";
import { createTargetOperations } from "./engine/target-operations";
import { createUnmanagedOperations } from "./engine/unmanaged-operations";
import { createUpdateOperations } from "./engine/update-operations";
import type { FileManager } from "./file-manager";
import type { HostEnvironment } from "./host-environment";
import { openAppearanceFile } from "./library/appearance-file";
import { createFullSearches } from "./library/full-searches";
import { openFullSearchesFile } from "./library/full-searches-file";
import { openGitHubAllowanceFile } from "./library/github-allowance-file";
import { openGitHubConnectionFile } from "./library/github-connection-file";
import { createLibraryTurns } from "./library/library-turns";
import { openScheduledAlertsFile } from "./library/scheduled-alerts-file";
import { createLibraryUpdates } from "./library/skill-updates";
import { openUpdateHistoryFile } from "./library/update-history-file";
import { openUpdateSettingsFile } from "./library/update-settings-file";
import { openWindowSettingsFile } from "./library/window-settings-file";
import { openGitHubAllowance } from "./sources/github-allowance";
import type { OpenGitHub } from "./sources/github-source-adapter";
import { openTargetSettingsFile } from "./targets/target-settings-file";

export interface CoreEngineOptions {
  now?: () => number;
  dataDir: string;
  host: HostEnvironment;
  openGitHub: OpenGitHub;
  fileManager: FileManager;
  openExternal(url: string): Promise<void>;
}

export function createCoreEngine({
  now = () => Date.now(),
  dataDir,
  host,
  openGitHub,
  fileManager,
  openExternal,
}: CoreEngineOptions): CoreEngine {
  const targetSettings = openTargetSettingsFile(
    join(
      dataDir,
      host.sandboxTargetsDir ? "sandbox-targets.json" : "targets.json"
    )
  );
  const windowSettings = openWindowSettingsFile(
    join(dataDir, "window-settings.json")
  );
  const appearance = openAppearanceFile(join(dataDir, "appearance.json"));
  const updateSettings = openUpdateSettingsFile(
    join(dataDir, "update-settings.json")
  );
  const history = openUpdateHistoryFile(join(dataDir, "update-history.json"));

  const turns = createLibraryTurns({ dataDir, host, targetSettings });
  const shutdown = createShutdown();
  const savedLogin = openGitHubConnectionFile(
    join(dataDir, "github-connection.json")
  );
  const { connection, createSourceAdapter } = openGitHub({
    read: savedLogin.read,
    save: (login) => turns.changeLibrary(() => savedLogin.save(login)),
    forget: () => turns.changeLibrary(savedLogin.forget),
  });
  const savedAllowances = openGitHubAllowanceFile(
    join(dataDir, "github-allowance.json")
  );
  const allowance = openGitHubAllowance({
    saved: {
      read: savedAllowances.read,
      save: (entries) =>
        turns.saveIfWritable(() => savedAllowances.save(entries)),
    },
    connection,
    now,
    createSourceAdapter,
  });
  const libraryUpdates = createLibraryUpdates({
    allowance,
    readManifest: turns.readManifest,
    history: {
      read: history.read,
      save(lastCheck, checked) {
        return turns.saveIfWritable(() => history.save(lastCheck, checked));
      },
    },
    getSettings: updateSettings.getUpdateSettings,
    now,
    isQuitting: shutdown.isClosing,
  });
  const fullSearches = createFullSearches({
    file: openFullSearchesFile(join(dataDir, "full-searches.json")),
    turns,
  });
  const context: EngineContext = {
    host,
    turns,
    targetSettings,
    allowance,
    libraryUpdates,
    fullSearches,
    describer: createSkillDescriber(libraryUpdates),
    fileManager,
    openExternal,
  };

  return {
    ...connection,
    async openGitHubPage(url) {
      const page = gitHubOrCliPage(url);

      if (!page) {
        throw new Error("Loadout only opens pages on GitHub.");
      }

      await openExternal(page);
    },
    openDataFolder: () => fileManager.openFolder(dataDir),
    ...createOverviewOperations(context),
    ...createInstallOperations(context),
    ...createSkillOperations(context),
    ...createTargetOperations(context),
    ...createUnmanagedOperations(context),
    ...createUpdateOperations(
      context,
      updateSettings.getUpdateSettings,
      shutdown
    ),
    recordCheckAlerts: openScheduledAlertsFile(
      join(dataDir, "scheduled-alerts.json"),
      turns.saveIfWritable
    ),
    async prepareToQuit() {
      await shutdown.close();
      await turns.afterChanges(async () => {});
    },

    getAppearance() {
      return turns.afterChanges(appearance.read);
    },
    setAppearance(choice) {
      return turns.changeLibrary(() => appearance.save(choice));
    },
    getWindowSettings: windowSettings.read,
    setWindowSettings(settings) {
      return turns.changeLibrary(() => windowSettings.save(settings));
    },
    getUpdateSettings: updateSettings.getUpdateSettings,
    setUpdateSettings(settings) {
      return turns.changeLibrary(() =>
        updateSettings.setUpdateSettings(settings)
      );
    },
  };
}
