import { inject, type InjectionKey } from "vue";
import type { LoadoutBridge } from "../../shared/loadout-bridge";

export type GitHubAccess = "signed-out" | "signed-in" | "unavailable";

export const loadoutBridgeKey: InjectionKey<LoadoutBridge> =
  Symbol("loadout-bridge");

export function useLoadoutBridge(): LoadoutBridge {
  const bridge = inject(loadoutBridgeKey);
  if (!bridge) {
    throw new Error("The loadout bridge has not been provided to the app.");
  }
  return bridge;
}
