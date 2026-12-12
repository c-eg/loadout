import type { CoreEngine } from '../core/api';

export type { Target } from '../core/api';

export type LoadoutBridge = CoreEngine;

export const loadoutBridgeChannels = {
  listTargets: 'loadout:list-targets',
  setTargetEnabled: 'loadout:set-target-enabled',
} as const satisfies Record<keyof LoadoutBridge, string>;
