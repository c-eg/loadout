import { contextBridge, ipcRenderer, webFrame } from "electron";
import {
  installProgressChannel,
  loadoutBridgeChannels,
  checkFinished,
  type InstallProgress,
  type LibrarySkill,
  navigate,
  type NavigationDestination,
  type LoadoutBridge,
  type LoadoutOperations,
  type CheckEvent,
  type LoadoutBridgeResponse,
} from "../shared/loadout-bridge";
import { desktopPlatform } from "../shared/window-chrome";

async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const response = (await ipcRenderer.invoke(
    channel,
    ...args
  )) as LoadoutBridgeResponse<unknown>;
  if (!response.ok) {
    throw new Error(response.message);
  }
  return response.value;
}

const operations = Object.fromEntries(
  Object.entries(loadoutBridgeChannels).map(([method, channel]) => [
    method,
    (...args: unknown[]) => invoke(channel, ...args),
  ])
) as unknown as LoadoutOperations;

const loadoutBridge: LoadoutBridge = {
  ...operations,
  platform: desktopPlatform(process.platform),
  getZoomFactor: () => webFrame.getZoomFactor(),
  async installSkills(requests, onProgress) {
    if (!onProgress) return operations.installSkills(requests);
    const id = crypto.randomUUID();
    const channel = installProgressChannel(id);
    const notify = (_event: unknown, progress: InstallProgress) =>
      onProgress(progress);
    ipcRenderer.on(channel, notify);
    try {
      return (await invoke(
        loadoutBridgeChannels.installSkills,
        requests,
        id
      )) as LibrarySkill[];
    } finally {
      ipcRenderer.off(channel, notify);
    }
  },
  onNavigate(listener) {
    const open = (_event: unknown, destination: NavigationDestination) =>
      listener(destination);
    ipcRenderer.on(navigate, open);
    return () => {
      ipcRenderer.off(navigate, open);
    };
  },
  onCheckFinished(listener) {
    const notify = (_event: unknown, result: CheckEvent) => listener(result);
    ipcRenderer.on(checkFinished, notify);
    return () => {
      ipcRenderer.off(checkFinished, notify);
    };
  },
};

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
