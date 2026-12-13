import type { WebContents } from "electron";
import { messageOf } from "../shared/error-message";
import {
  loadoutBridgeChannels,
  type LoadoutBridge,
  type LoadoutBridgeResponse,
} from "../shared/loadout-bridge";

export function registerLoadoutBridgeHandlers(
  contents: WebContents,
  rendererUrl: string,
  bridge: LoadoutBridge
): void {
  function handle<Args extends unknown[], T>(
    method: keyof LoadoutBridge,
    operation: (...args: Args) => Promise<T>
  ) {
    contents.ipc.handle(
      loadoutBridgeChannels[method],
      async (event, ...args: Args): Promise<LoadoutBridgeResponse<T>> => {
        const frame = event.senderFrame;
        if (
          !frame ||
          frame !== contents.mainFrame ||
          frame.url !== rendererUrl
        ) {
          return { ok: false, message: "This page cannot access loadout." };
        }
        try {
          return { ok: true, value: await operation(...args) };
        } catch (error) {
          return { ok: false, message: messageOf(error) };
        }
      }
    );
  }

  handle("getGitHubStatus", bridge.getGitHubStatus);
  handle("startGitHubSignIn", bridge.startGitHubSignIn);
  handle("pollGitHubSignIn", bridge.pollGitHubSignIn);
  handle("cancelGitHubSignIn", bridge.cancelGitHubSignIn);
  handle("signOutOfGitHub", bridge.signOutOfGitHub);
  handle("copyGitHubCode", bridge.copyGitHubCode);
  handle("openGitHubVerification", bridge.openGitHubVerification);
  handle("listTargets", bridge.listTargets);
  handle("setTargetEnabled", bridge.setTargetEnabled);
  handle("previewSource", bridge.previewSource);
  handle("installSkills", bridge.installSkills);
  handle("listLibrarySkills", bridge.listLibrarySkills);
  handle("setSkillActiveInTarget", bridge.setSkillActiveInTarget);
  handle("removeSkillFromLibrary", bridge.removeSkillFromLibrary);
  handle("checkTargetCopy", bridge.checkTargetCopy);
  handle("restoreTargetCopy", bridge.restoreTargetCopy);
  handle("stopManagingTargetCopy", bridge.stopManagingTargetCopy);
  handle("findUnmanagedCollisions", bridge.findUnmanagedCollisions);
  handle("listUnmanagedSkills", bridge.listUnmanagedSkills);
  handle("openUnmanagedSkillFolder", bridge.openUnmanagedSkillFolder);
  handle("removeUnmanagedSkill", bridge.removeUnmanagedSkill);
}
