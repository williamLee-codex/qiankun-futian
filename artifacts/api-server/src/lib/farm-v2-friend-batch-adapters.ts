import type { FriendBatchAdapters } from "./farm-v2-friend-batch-mount";

/**
 * Registration point for the Core-side adapters the batch routes need.
 * Nothing registers them yet, so the routes stay closed; this module exists so
 * the mount does not have to be rewritten when the Core peer ships them.
 */
let registered: FriendBatchAdapters = {};

export function registerFriendBatchAdapters(next: FriendBatchAdapters) {
  registered = { ...registered, ...next };
}

export function readFriendBatchAdapters(): FriendBatchAdapters {
  return registered;
}
