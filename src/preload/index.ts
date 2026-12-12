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
};

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
