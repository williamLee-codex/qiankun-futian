/** A single deadline covers both session renewal and the subsequent state read. */
export async function recoverFarmConnection<T>(
  renew: (signal: AbortSignal) => Promise<void>,
  read: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException("Farm recovery timed out", "TimeoutError");
      controller.abort(error);
      reject(error);
    }, 5000);
  });
  try {
    return await Promise.race([expiry, (async () => {
      await renew(controller.signal);
      controller.signal.throwIfAborted();
      return read(controller.signal);
    })()]);
  } finally {
    clearTimeout(timer);
  }
}
