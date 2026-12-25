import { join } from "node:path";
import type { CoreEngine, GitHubAccount } from "./api";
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
import {
  openGitHubAllowance,
  type CreateSourceAdapter,
} from "./library/github-allowance-file";
import { createLibraryTurns } from "./library/library-turns";
import { openScheduledAlertsFile } from "./library/scheduled-alerts-file";
import { createLibraryUpdates } from "./library/skill-updates";
import { openUpdateHistoryFile } from "./library/update-history-file";
import { openUpdateSettingsFile } from "./library/update-settings-file";
import { openWindowSettingsFile } from "./library/window-settings-file";
import { openTargetSettingsFile } from "./targets/target-settings-file";

export interface CoreEngineOptions {
  now?: () => number;
  dataDir: string;
  host: HostEnvironment;
  createSourceAdapter: CreateSourceAdapter;
  gitHub: GitHubAccount;
  fileManager: FileManager;
  openExternal(url: string): Promise<void>;
}

// Opens the user's files and puts the operations on them together. Each group of
// operations is in its own file under engine/.
export function createCoreEngine({
  now = () => Date.now(),
  dataDir,
  host,
  createSourceAdapter,
  gitHub,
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
  const allowance = openGitHubAllowance(
    join(dataDir, "github-allowance.json"),
    gitHub,
    now,
    createSourceAdapter,
    turns.saveIfWritable
  );
  const libraryUpdates = createLibraryUpdates(
    allowance,
    turns.readManifest,
    {
      read: history.read,
      save(lastCheck, checked) {
        return turns.saveIfWritable(() => history.save(lastCheck, checked));
      },
    },
    updateSettings.getUpdateSettings,
    now,
    shutdown.isClosing
  );
  const context: EngineContext = {
    host,
    turns,
    targetSettings,
    allowance,
    libraryUpdates,
    describer: createSkillDescriber(turns, libraryUpdates),
    fileManager,
    openExternal,
  };

  return {
    ...gitHub,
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
      // Finish the current download and placement, without starting another
      // automatic update or waiting for unrelated Source checks.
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
