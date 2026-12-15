import userEvent, { type UserEvent } from "@testing-library/user-event";
import { render } from "@testing-library/vue";
import type { CoreEngine } from "../../../core/api";
import type {
  LoadoutBridge,
  ScheduledCheckResult,
} from "../../../shared/loadout-bridge";
import App from "../App.vue";
import { loadoutBridgeKey } from "../loadout-bridge";

export type { UserEvent };

/**
 * Disables user-event's default `delay: 0` (`setTimeout(..., 0)` per keystroke),
 * which Windows rounds up to its ~15.6ms timer tick and stalls typing tests.
 */
export function setupUser(): UserEvent {
  return userEvent.setup({ delay: null });
}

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
