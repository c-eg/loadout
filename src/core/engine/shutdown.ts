// Lets the update under way finish before Loadout closes, without starting
// another one.
export function createShutdown() {
  let closing = false;
  const running = new Set<Promise<unknown>>();

  return {
    isClosing: () => closing,
    async track<T>(work: Promise<T>): Promise<T> {
      running.add(work);

      try {
        return await work;
      } finally {
        running.delete(work);
      }
    },
    async close(): Promise<void> {
      closing = true;
      await Promise.allSettled(running);
    },
  };
}

export type Shutdown = ReturnType<typeof createShutdown>;
