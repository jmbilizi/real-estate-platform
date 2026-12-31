export interface CheckQueue {
  enqueue(id: string): void;
  /** Resolves when no check is waiting or running. */
  idle(): Promise<void>;
}

/** One check at a time, in order. A failed check is logged and the row stays `checking`. */
export function createCheckQueue(run: (id: string) => Promise<void>): CheckQueue {
  let tail: Promise<void> = Promise.resolve();
  const waiting = new Set<string>();
  return {
    enqueue(id) {
      if (waiting.has(id)) return;
      waiting.add(id);
      tail = tail.then(() =>
        run(id)
          .catch((error: unknown) => console.error(`Check of file ${id} failed:`, error))
          .finally(() => waiting.delete(id)),
      );
    },
    idle: () => tail,
  };
}
