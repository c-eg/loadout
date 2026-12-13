import { render } from "@testing-library/vue";
import type { LoadoutBridge } from "../../../shared/loadout-bridge";
import App from "../App.vue";
import { loadoutBridgeKey } from "../loadout-bridge";

export function renderLoadout(bridge: LoadoutBridge) {
  return render(App, {
    global: { provide: { [loadoutBridgeKey as symbol]: bridge } },
  });
}
