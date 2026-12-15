import { render } from "@testing-library/vue";
import type { CoreEngine } from "../../../core/api";
import type {
  LoadoutBridge,
  ScheduledCheckResult,
} from "../../../shared/loadout-bridge";
import App from "../App.vue";
import { loadoutBridgeKey } from "../loadout-bridge";

export function renderLoadout(
  bridge: CoreEngine & Partial<LoadoutBridge>
): ReturnType<typeof render> & {
  finishScheduledCheck(result: ScheduledCheckResult): void;
} {
  const listeners = new Set<(result: ScheduledCheckResult) => void>();
  const onScheduledCheck: LoadoutBridge["onScheduledCheck"] = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const app = render(App, {
    global: {
      provide: {
        [loadoutBridgeKey as symbol]: {
          platform: "linux",
          onScheduledCheck,
          ...bridge,
        },
      },
    },
  });
  return {
    ...app,
    finishScheduledCheck(result: ScheduledCheckResult) {
      for (const listener of listeners) listener(result);
    },
  };
}
