// Hold an external response until the test releases it.
export function gate() {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });

  return { waiting, release };
}
