import { render } from "@testing-library/vue";
import type { CoreEngine } from "../../../core/api";
import type { LoadoutBridge } from "../../../shared/loadout-bridge";
import App from "../App.vue";
import { loadoutBridgeKey } from "../loadout-bridge";

export function renderLoadout(bridge: CoreEngine & Partial<LoadoutBridge>) {
  return render(App, {
    global: {
      provide: {
        [loadoutBridgeKey as symbol]: {
          onScheduledCheck: () => () => {},
          ...bridge,
        },
      },
    },
  });
}
