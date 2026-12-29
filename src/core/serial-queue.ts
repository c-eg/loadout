export type SerialQueue = <T>(task: () => Promise<T>) => Promise<T>;

export function createSerialQueue(): SerialQueue {
  let pending: Promise<unknown> = Promise.resolve();

  return (task) => {
    const run = pending.then(task);
    pending = run.catch(() => undefined);

    return run;
  };
}
