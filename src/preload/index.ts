import { contextBridge, ipcRenderer } from "electron";
import {
  loadoutBridgeChannels,
  type LoadoutBridge,
} from "../shared/loadout-bridge";

const loadoutBridge: LoadoutBridge = {
  listTargets: () => ipcRenderer.invoke(loadoutBridgeChannels.listTargets),
  setTargetEnabled: (targetId, enabled) =>
    ipcRenderer.invoke(
      loadoutBridgeChannels.setTargetEnabled,
      targetId,
      enabled
    ),
  addCustomTarget: (details) =>
    ipcRenderer.invoke(loadoutBridgeChannels.addCustomTarget, details),
  removeCustomTarget: (targetId) =>
    ipcRenderer.invoke(loadoutBridgeChannels.removeCustomTarget, targetId),
  chooseFolder: () => ipcRenderer.invoke(loadoutBridgeChannels.chooseFolder),
};

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
