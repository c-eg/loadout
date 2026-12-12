import type { CoreEngine } from "../core/api";

export type {
  AddCustomTargetResult,
  CustomTarget,
  CustomTargetProblem,
  NewCustomTarget,
  Target,
} from "../core/api";

export interface NativeDialogs {
  chooseFolder(): Promise<string | undefined>;
}

export type LoadoutBridge = CoreEngine & NativeDialogs;

export const loadoutBridgeChannels = {
  listTargets: "loadout:list-targets",
  setTargetEnabled: "loadout:set-target-enabled",
  addCustomTarget: "loadout:add-custom-target",
  removeCustomTarget: "loadout:remove-custom-target",
  chooseFolder: "loadout:choose-folder",
} as const satisfies Record<keyof LoadoutBridge, string>;
