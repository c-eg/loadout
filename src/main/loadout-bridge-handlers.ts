import type { WebContents } from "electron";
import { messageOf } from "../shared/error-message";
import {
  installProgressChannel,
  type InstallProgress,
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
        const isTrusted = () =>
          !contents.isDestroyed() &&
          frame === contents.mainFrame &&
          frame.url === rendererUrl;
        if (!frame || !isTrusted()) {
          return { ok: false, message: "This page cannot access Loadout." };
        }
        try {
          if (method === "installSkills" && typeof args[1] === "string") {
            const progressChannel = installProgressChannel(args[1]);
            args[1] = (progress: InstallProgress) => {
              try {
                if (isTrusted()) frame.send(progressChannel, progress);
              } catch {
                // A disposed frame must not abort the underlying installation.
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
