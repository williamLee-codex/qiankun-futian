/** Farm -> 站內信 entry. The return path travels in the URL so it survives the
 * page change; only a plain same-origin path is ever attached. */
export function buildInboxHref(location: { pathname: string; search?: string }): string {
  const path = location.pathname + (location.search ?? "");
  const safe = path.startsWith("/") && !path.startsWith("//") && !path.includes("\\") && path.length <= 2048 && !path.startsWith("/inbox");
  return safe ? `/inbox?from=${encodeURIComponent(path)}` : "/inbox";
}
