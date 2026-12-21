import { render } from "@testing-library/vue";
import { ref } from "vue";
import type { CoreEngine } from "../../../core/api";
import {
  previewSourceForRenderer,
  type LoadoutBridge,
  type CheckEvent,
  type LibraryDestination,
} from "../../../shared/loadout-bridge";
import App from "../App.vue";
import { modalCountKey } from "../dialogs/modal-state";
import { loadoutBridgeKey } from "../loadout-bridge";
import { createToasts, toastsKey } from "../toasts";

export function renderLoadout(
  bridge: CoreEngine & Partial<LoadoutBridge>
): ReturnType<typeof render> & {
  notify: ReturnType<typeof createToasts>["notify"];
  finishScheduledCheck(result: CheckEvent): void;
  activateNotification(destination: LibraryDestination): void;
} {
  const activations = new Set<(destination: LibraryDestination) => void>();
  const onOpenLibrary: LoadoutBridge["onOpenLibrary"] = (listener) => {
    activations.add(listener);
    return () => activations.delete(listener);
  };
  const listeners = new Set<(result: CheckEvent) => void>();
  const onCheckFinished: LoadoutBridge["onCheckFinished"] = (listener) => {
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
          getZoomFactor: () => 1,
          onCheckFinished,
          onOpenLibrary,
          ...bridge,
          previewSource: previewSourceForRenderer(bridge),
        },
      },
    },
  });
  return {
    ...app,
    notify: toasts.notify,
    activateNotification(destination: LibraryDestination) {
      for (const listener of activations) listener(destination);
    },
    finishScheduledCheck(result: CheckEvent) {
      for (const listener of listeners) listener(result);
    },
  };
}
