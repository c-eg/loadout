import { contextBridge, ipcRenderer } from "electron";
import {
  loadoutBridgeChannels,
  scheduledCheckFinished,
  type LoadoutBridge,
  type LoadoutOperations,
  type ScheduledCheckResult,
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
  onScheduledCheck(listener) {
    const notify = (_event: unknown, result: ScheduledCheckResult) =>
      listener(result);
    ipcRenderer.on(scheduledCheckFinished, notify);
    return () => {
      ipcRenderer.off(scheduledCheckFinished, notify);
    };
  },
};

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
