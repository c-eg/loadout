import { onScopeDispose, watch } from "vue";

// Return the current immutable view state when it's safe to refresh, or
// undefined while busy. A new state invalidates any read still in flight.
export function useBackgroundRefresh<State extends object, Data>(
  readyState: () => State | undefined,
  read: () => Promise<Data>,
  apply: (shown: State, data: Data) => void
) {
  let pending = false;
  let reading = false;
  let disposed = false;
  onScopeDispose(() => {
    disposed = true;
  });

  async function drain() {
    if (reading) return;
    reading = true;
    try {
      while (pending) {
        if (disposed) return;
        const shown = readyState();
        if (!shown) return;
        pending = false;
        let data: Data;
        try {
          data = await read();
        } catch {
          // Keep the last good data. Retry only on another request.
          continue;
        }
        if (disposed) return;
        if (readyState() === shown) apply(shown, data);
        else pending = true;
      }
    } finally {
      reading = false;
    }
  }

  watch(readyState, () => {
    if (pending) void drain();
  });

  return {
    request() {
      pending = true;
      void drain();
    },
    // A foreground load already covers requests made before it started.
    clearPending() {
      pending = false;
    },
  };
}
