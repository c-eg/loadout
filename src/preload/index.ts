import { contextBridge, ipcRenderer } from "electron";
import {
  loadoutBridgeChannels,
  type LoadoutBridge,
  type LoadoutBridgeResponse,
} from "../shared/loadout-bridge";

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const response = (await ipcRenderer.invoke(
    channel,
    ...args
  )) as LoadoutBridgeResponse<T>;
  if (!response.ok) {
    throw new Error(response.message);
  }
  return response.value;
}

const loadoutBridge: LoadoutBridge = {
  listTargets: () => invoke(loadoutBridgeChannels.listTargets),
  setTargetEnabled: (targetId, enabled) =>
    invoke(loadoutBridgeChannels.setTargetEnabled, targetId, enabled),
  previewSkill: (sourceInput) =>
    invoke(loadoutBridgeChannels.previewSkill, sourceInput),
  installSkill: (request) =>
    invoke(loadoutBridgeChannels.installSkill, request),
  listLibrarySkills: () => invoke(loadoutBridgeChannels.listLibrarySkills),
};

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
