import { BrowserWindow, dialog, type OpenDialogOptions } from "electron";
import type { NativeDialogs } from "../shared/loadout-bridge";

const chooseFolderOptions: OpenDialogOptions = {
  title: "Choose a folder for this Target",
  buttonLabel: "Choose Folder",
  properties: ["openDirectory", "createDirectory"],
};

export const nativeDialogs: NativeDialogs = {
  async chooseFolder() {
    const parentWindow = BrowserWindow.getFocusedWindow();
    const { canceled, filePaths } = parentWindow
      ? await dialog.showOpenDialog(parentWindow, chooseFolderOptions)
      : await dialog.showOpenDialog(chooseFolderOptions);
    return canceled ? undefined : filePaths[0];
  },
};
