/**
 * Farm -> 站內信 entry.
 *
 * In the embedded shell window.location is the iframe URL, not the page the
 * player is actually on, so the return path comes from the host: the referring
 * host page when it is same-origin, otherwise the known host entry. Only a small
 * allow-list of view parameters travels, never a token, code or session value,
 * and the fragment is dropped.
 */
const HOST_ENTRY = "/futian";
const SAFE_PARAMS = new Set(["tab", "panel", "land", "view", "scene"]);
const SECRET_PARAMS = /token|auth|code|session|ticket|secret|password|key|sig|jwt/i;

/** Raw (unencoded) view query, so the final href is encoded exactly once. */
export function safeViewQuery(search: string): string {
  const params = new URLSearchParams(search);
  const parts: string[] = [];
  for (const [key, value] of params) {
    if (SAFE_PARAMS.has(key) && !SECRET_PARAMS.test(key) && value.length <= 200) parts.push(key + "=" + value);
  }
  return parts.length ? "?" + parts.join("&") : "";
}

function safePath(path: string): string | null {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return null;
  if (path.length > 2048 || /[\r\n\t]/.test(path)) return null;
  const normalized = path.replace(/\/+$/, "").toLowerCase();
  if (normalized === "" || normalized === "/inbox") return null;
  return path;
}

export type FarmInboxHref = "/inbox" | `/inbox?${string}`;

export function buildInboxHref(input: {
  pathname: string;
  search?: string;
  embedded?: boolean;
  referrer?: string | null;
  origin?: string;
}): FarmInboxHref {
  let target: string | null;
  if (input.embedded) {
    // Inside the shell window.location is the iframe URL, so it is never used.
    try {
      const url = new URL(input.referrer ?? "");
      target = input.origin && url.origin === input.origin
        ? safePath(url.pathname + safeViewQuery(url.search))
        : null;
    } catch {
      target = null;
    }
    if (!target) target = HOST_ENTRY;
  } else {
    target = safePath(input.pathname + safeViewQuery(input.search ?? ""));
  }
  return target ? `/inbox?${new URLSearchParams({ from: target })}` : "/inbox";
}
