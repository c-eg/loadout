import { render } from "@testing-library/vue";
import { ref } from "vue";
import type { CoreEngine } from "../../../core/api";
import {
  installSkillsForRenderer,
  loadoutBridgeChannels,
  outcomeOf,
  previewSourceForRenderer,
  type LoadoutBridge,
  type LoadoutOperations,
  type CheckEvent,
  type Destination,
} from "../../../shared/loadout-bridge";
import App from "../App.vue";
import { modalCountKey } from "../dialogs/modal-state";
import { loadoutBridgeKey } from "../loadout-bridge";
import { createToasts, toastsKey } from "../toasts";

// Electron copies every argument on its way to the main process and refuses
// what it can't copy, such as Vue's reactive arrays.
function copyArguments(bridge: Partial<LoadoutOperations>) {
  return Object.fromEntries(
    Object.keys(loadoutBridgeChannels).flatMap((name) => {
      const operation = bridge[name as keyof LoadoutOperations] as
        ((...args: unknown[]) => unknown) | undefined;

      if (!operation) {
        return [];
      }

      return [
        [
          name,
          async (...args: unknown[]) =>
            operation(
              ...args.map((arg) =>
                typeof arg === "function" ? arg : structuredClone(arg)
              )
            ),
        ],
      ];
    })
  );
}

export interface RenderedLoadout extends ReturnType<typeof render> {
  notify: ReturnType<typeof createToasts>["notify"];
  finishScheduledCheck(result: CheckEvent): void;
  navigate(destination: Destination): void;
}

export function renderLoadout(
  bridge: CoreEngine & Partial<LoadoutBridge>
): RenderedLoadout {
  const activations = new Set<(destination: Destination) => void>();

  function onNavigate(listener: (destination: Destination) => void) {
    activations.add(listener);

    return () => activations.delete(listener);
  }

  const listeners = new Set<(result: CheckEvent) => void>();

  function onCheckFinished(listener: (result: CheckEvent) => void) {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  }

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
          onNavigate,
          ...bridge,
          ...copyArguments({
            ...bridge,
            previewSource: previewSourceForRenderer(bridge),
            installSkills: installSkillsForRenderer(bridge),
            checkForUpdates: () => outcomeOf(bridge.checkForUpdates()),
          }),
        },
      },
    },
  });

  return {
    ...app,
    notify: toasts.notify,
    navigate(destination: Destination) {
      for (const listener of activations) {
        listener(destination);
      }
    },
    finishScheduledCheck(result: CheckEvent) {
      for (const listener of listeners) {
        listener(result);
      }
    },
  };
}
