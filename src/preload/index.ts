import { contextBridge, ipcRenderer } from "electron";
import {
  loadoutBridgeChannels,
  type LoadoutBridge,
  type LoadoutBridgeResponse,
} from "../shared/loadout-bridge";

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const response = (await ipcRenderer.invoke(
    channel,
    ...args
  )) as LoadoutBridgeResponse<T>;
  if (!response.ok) {
    throw new Error(response.message);
  }
  return response.value;
}

const loadoutBridge: LoadoutBridge = {
  getGitHubStatus: () => invoke(loadoutBridgeChannels.getGitHubStatus),
  startGitHubSignIn: () => invoke(loadoutBridgeChannels.startGitHubSignIn),
  pollGitHubSignIn: () => invoke(loadoutBridgeChannels.pollGitHubSignIn),
  cancelGitHubSignIn: () => invoke(loadoutBridgeChannels.cancelGitHubSignIn),
  signOutOfGitHub: () => invoke(loadoutBridgeChannels.signOutOfGitHub),
  copyGitHubCode: () => invoke(loadoutBridgeChannels.copyGitHubCode),
  openGitHubVerification: () =>
    invoke(loadoutBridgeChannels.openGitHubVerification),
  listTargets: () => invoke(loadoutBridgeChannels.listTargets),
  setTargetEnabled: (targetId, enabled) =>
    invoke(loadoutBridgeChannels.setTargetEnabled, targetId, enabled),
  previewSource: (sourceInput) =>
    invoke(loadoutBridgeChannels.previewSource, sourceInput),
  installSkills: (requests) =>
    invoke(loadoutBridgeChannels.installSkills, requests),
  listLibrarySkills: () => invoke(loadoutBridgeChannels.listLibrarySkills),
  setSkillActiveInTarget: (change) =>
    invoke(loadoutBridgeChannels.setSkillActiveInTarget, change),
  removeSkillFromLibrary: (skillName) =>
    invoke(loadoutBridgeChannels.removeSkillFromLibrary, skillName),
  checkTargetCopy: (copy) =>
    invoke(loadoutBridgeChannels.checkTargetCopy, copy),
  restoreTargetCopy: (restore) =>
    invoke(loadoutBridgeChannels.restoreTargetCopy, restore),
  stopManagingTargetCopy: (copy) =>
    invoke(loadoutBridgeChannels.stopManagingTargetCopy, copy),
  findUnmanagedCollisions: (skillNames, targetIds) =>
    invoke(
      loadoutBridgeChannels.findUnmanagedCollisions,
      skillNames,
      targetIds
    ),
  listUnmanagedSkills: () => invoke(loadoutBridgeChannels.listUnmanagedSkills),
  openUnmanagedSkillFolder: (skill) =>
    invoke(loadoutBridgeChannels.openUnmanagedSkillFolder, skill),
  removeUnmanagedSkill: (skill) =>
    invoke(loadoutBridgeChannels.removeUnmanagedSkill, skill),
};

contextBridge.exposeInMainWorld("loadout", loadoutBridge);
