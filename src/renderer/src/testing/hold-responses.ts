// Delay the response independently of when the engine takes its snapshot.
export function holdResponses() {
  const held: Array<{ answer: () => void; answered: Promise<unknown> }> = [];

  function hold<T>(read: () => Promise<T>) {
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    }).then(read);
    held.push({ answer, answered });

    return answered;
  }

  return { held, hold };
}
