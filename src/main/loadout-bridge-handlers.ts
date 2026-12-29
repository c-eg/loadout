import type { WebContents } from "electron";
import { messageOf } from "../shared/error-message";
import {
  loadoutBridgeChannels,
  methodsWithProgress,
  progressChannel,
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
    const reportsProgress = methodsWithProgress.some((name) => name === method);
    contents.ipc.handle(
      channel,
      async (event, ...args): Promise<LoadoutBridgeResponse<unknown>> => {
        const frame = event.senderFrame;

        function isTrusted() {
          return (
            !contents.isDestroyed() &&
            frame === contents.mainFrame &&
            frame.url === rendererUrl
          );
        }

        if (!frame || !isTrusted()) {
          return { ok: false, message: "This page cannot access Loadout." };
        }

        try {
          if (reportsProgress && typeof args[1] === "string") {
            const replyChannel = progressChannel(args[1]);
            args[1] = (progress: unknown) => {
              try {
                if (isTrusted()) {
                  frame.send(replyChannel, progress);
                }
              } catch {
                // A disposed frame must not abort the underlying change.
              }
            };
          }

          return { ok: true, value: await operation.apply(bridge, args) };
        } catch (error) {
          return { ok: false, message: messageOf(error) };
        }
      }
    );
  }
}
