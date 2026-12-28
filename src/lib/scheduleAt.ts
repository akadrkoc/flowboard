// setTimeout stores its delay in 32 bits (about 24.8 days). A longer delay
// overflows and fires immediately.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** Runs `callback` at the given time, however far away. Returns a cancel function. */
export function scheduleAt(timestamp: number, callback: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;

  const waitNext = () => {
    const remaining = timestamp - Date.now();
    if (remaining <= 0) {
      callback();
      return;
    }
    timer = setTimeout(waitNext, Math.min(remaining, MAX_TIMEOUT_MS));
  };

  timer = setTimeout(waitNext, 0);
  return () => clearTimeout(timer);
}
