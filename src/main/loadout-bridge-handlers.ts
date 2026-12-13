import type { IpcMain } from "electron";
import { messageOf } from "../shared/error-message";
import {
  loadoutBridgeChannels,
  type InstallSkillRequest,
  type LoadoutBridge,
  type LoadoutBridgeResponse,
} from "../shared/loadout-bridge";

async function respond<T>(
  operation: () => Promise<T>
): Promise<LoadoutBridgeResponse<T>> {
  try {
    return { ok: true, value: await operation() };
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
}

export function registerLoadoutBridgeHandlers(
  ipcMain: IpcMain,
  bridge: LoadoutBridge
): void {
  ipcMain.handle(loadoutBridgeChannels.listTargets, () =>
    respond(() => bridge.listTargets())
  );
  ipcMain.handle(
    loadoutBridgeChannels.setTargetEnabled,
    (_event, targetId: string, enabled: boolean) =>
      respond(() => bridge.setTargetEnabled(targetId, enabled))
  );
  ipcMain.handle(
    loadoutBridgeChannels.previewSkill,
    (_event, sourceInput: string) =>
      respond(() => bridge.previewSkill(sourceInput))
  );
  ipcMain.handle(
    loadoutBridgeChannels.installSkill,
    (_event, request: InstallSkillRequest) =>
      respond(() => bridge.installSkill(request))
  );
  ipcMain.handle(loadoutBridgeChannels.listLibrarySkills, () =>
    respond(() => bridge.listLibrarySkills())
  );
}
