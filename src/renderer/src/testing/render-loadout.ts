import { render } from "@testing-library/vue";
import { ref } from "vue";
import type { CoreEngine } from "../../../core/api";
import {
  previewSourceForRenderer,
  type LoadoutBridge,
  type ScheduledCheckResult,
} from "../../../shared/loadout-bridge";
import App from "../App.vue";
import { modalCountKey } from "../dialogs/modal-state";
import { loadoutBridgeKey } from "../loadout-bridge";
import { createToasts, toastsKey } from "../toasts";

export function renderLoadout(
  bridge: CoreEngine & Partial<LoadoutBridge>
): ReturnType<typeof render> & {
  notify: ReturnType<typeof createToasts>["notify"];
  finishScheduledCheck(result: ScheduledCheckResult): void;
} {
  const listeners = new Set<(result: ScheduledCheckResult) => void>();
  const onScheduledCheck: LoadoutBridge["onScheduledCheck"] = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const toasts = createToasts();
  const app = render(App, {
    global: {
      provide: {
        [modalCountKey as symbol]: ref(0),
        [toastsKey as symbol]: toasts,
        [loadoutBridgeKey as symbol]: {
          platform: "linux",
          onScheduledCheck,
          ...bridge,
          previewSource: previewSourceForRenderer(bridge),
        },
      },
    },
  });
  return {
    ...app,
    notify: toasts.notify,
    finishScheduledCheck(result: ScheduledCheckResult) {
      for (const listener of listeners) listener(result);
    },
  };
}
