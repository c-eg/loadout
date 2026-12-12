/// <reference types="vite/client" />

import type { LoadoutBridge } from '../../shared/loadout-bridge';

declare global {
  interface Window {
    loadout: LoadoutBridge;
  }
}
