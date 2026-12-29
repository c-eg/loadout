import { contextBridge, ipcRenderer, webFrame } from "electron";
import {
  loadoutBridgeChannels,
  type methodsWithProgress,
  checkFinished,
  gitHubStatusChanged,
  type GitHubStatus,
  navigate,
  progressChannel,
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
  function hear(_event: unknown, value: T) {
    return listener(value);
  }

  ipcRenderer.on(channel, hear);

  return () => {
    ipcRenderer.off(channel, hear);
  };
}

// A callback can't cross to the main process, so progress arrives on a channel
// of its own.
async function invokeWithProgress<Progress>(
  method: (typeof methodsWithProgress)[number],
  requests: unknown[],
  onProgress?: (progress: Progress) => void
): Promise<unknown> {
  const channel = loadoutBridgeChannels[method];

  if (!onProgress) {
    return invoke(channel, requests);
  }

  const id = crypto.randomUUID();
  const stopListening = listen(progressChannel(id), onProgress);

  try {
    return await invoke(channel, requests, id);
  } finally {
    stopListening();
  }
}

const loadoutBridge: LoadoutBridge = {
  ...operations,
  platform: desktopPlatform(process.platform),
  getZoomFactor: () => webFrame.getZoomFactor(),
  installSkills: (...install) =>
    invokeWithProgress("installSkills", ...install) as ReturnType<
      LoadoutOperations["installSkills"]
    >,
  updateSkills: (...update) =>
    invokeWithProgress("updateSkills", ...update) as ReturnType<
      LoadoutOperations["updateSkills"]
    >,
  onNavigate: (listener) => listen<Destination>(navigate, listener),
  onCheckFinished: (listener) => listen<CheckEvent>(checkFinished, listener),
  onGitHubStatusChange: (listener) =>
    listen<GitHubStatus>(gitHubStatusChanged, listener),
};

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
