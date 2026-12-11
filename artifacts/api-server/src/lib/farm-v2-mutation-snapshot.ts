export async function completeFarmV2Mutation<T extends object, S, F>(input: {
  mutate: () => Promise<T>;
  settle: () => Promise<F>;
  read: (settlement: F) => Promise<S>;
}) {
  const result = await input.mutate();
  // A replayed mutation receipt is historical. Always read current committed
  // state after settlement rather than attaching state to the durable receipt.
  const settlement = await input.settle();
  const snapshot = await input.read(settlement);
  return { ...result, snapshot };
}
