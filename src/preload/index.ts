import { contextBridge, ipcRenderer, webFrame } from "electron";
import {
  installProgressChannel,
  loadoutBridgeChannels,
  checkFinished,
  gitHubStatusChanged,
  type GitHubStatus,
  type InstallProgress,
  navigate,
  type LoadoutBridge,
  type LoadoutOperations,
  type CheckEvent,
  type LoadoutBridgeResponse,
  type Destination,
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

function listen<T>(channel: string, listener: (value: T) => void) {
  const hear = (_event: unknown, value: T) => listener(value);
  ipcRenderer.on(channel, hear);
  return () => {
    ipcRenderer.off(channel, hear);
  };
}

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
      )) as Awaited<ReturnType<LoadoutOperations["installSkills"]>>;
    } finally {
      ipcRenderer.off(channel, notify);
    }
  },
  onNavigate: (listener) => listen<Destination>(navigate, listener),
  onCheckFinished: (listener) => listen<CheckEvent>(checkFinished, listener),
  onGitHubStatusChange: (listener) =>
    listen<GitHubStatus>(gitHubStatusChanged, listener),
};

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
