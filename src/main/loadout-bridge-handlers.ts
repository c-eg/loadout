import type { WebContents } from "electron";
import { messageOf } from "../shared/error-message";
import {
  loadoutBridgeChannels,
  type LoadoutOperations,
  type LoadoutBridgeResponse,
} from "../shared/loadout-bridge";

export function registerLoadoutBridgeHandlers(
  contents: WebContents,
  rendererUrl: string,
  bridge: LoadoutOperations
): void {
  for (const [method, channel] of Object.entries(loadoutBridgeChannels)) {
    const operation = bridge[method as keyof LoadoutOperations] as (
      ...args: unknown[]
    ) => Promise<unknown>;
    contents.ipc.handle(
      channel,
      async (event, ...args): Promise<LoadoutBridgeResponse<unknown>> => {
        const frame = event.senderFrame;
        if (
          !frame ||
          frame !== contents.mainFrame ||
          frame.url !== rendererUrl
        ) {
          return { ok: false, message: "This page cannot access Loadout." };
        }
        try {
          return { ok: true, value: await operation.apply(bridge, args) };
        } catch (error) {
          return { ok: false, message: messageOf(error) };
        }
      }
    );
  }
}
