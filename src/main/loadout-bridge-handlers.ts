import type { IpcMain } from "electron";
import {
  loadoutBridgeChannels,
  type LoadoutBridge,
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
}
