import type { IpcMain } from "electron";
import {
  loadoutBridgeChannels,
  type LoadoutBridge,
  type NewCustomTarget,
} from "../shared/loadout-bridge";

export function registerLoadoutBridgeHandlers(
  ipcMain: IpcMain,
  bridge: LoadoutBridge
): void {
  ipcMain.handle(loadoutBridgeChannels.listTargets, () => bridge.listTargets());
  ipcMain.handle(
    loadoutBridgeChannels.setTargetEnabled,
    (_event, targetId: string, enabled: boolean) =>
      bridge.setTargetEnabled(targetId, enabled)
  );
  ipcMain.handle(
    loadoutBridgeChannels.addCustomTarget,
    (_event, details: NewCustomTarget) => bridge.addCustomTarget(details)
  );
  ipcMain.handle(
    loadoutBridgeChannels.removeCustomTarget,
    (_event, targetId: string) => bridge.removeCustomTarget(targetId)
  );
  ipcMain.handle(loadoutBridgeChannels.chooseFolder, () =>
    bridge.chooseFolder()
  );
}
