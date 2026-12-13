import { contextBridge, ipcRenderer } from "electron";
import {
  loadoutBridgeChannels,
  type LoadoutBridge,
  type LoadoutBridgeResponse,
} from "../shared/loadout-bridge";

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

const loadoutBridge = Object.fromEntries(
  Object.entries(loadoutBridgeChannels).map(([method, channel]) => [
    method,
    (...args: unknown[]) => invoke(channel, ...args),
  ])
) as unknown as LoadoutBridge;

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
