type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
type Size = Pick<Rect, "width" | "height">;
type Placement = { side: "right" | "left" | "bottom" | "top"; x: number; y: number };

const gap = 10;
const padding = 8;

export function placeInventoryDetail(anchor: Rect, card: Size, bounds: Rect, occupied: readonly Rect[] = []): Placement | null {
  if (anchor.width <= 0 || anchor.height <= 0 || card.width <= 0 || card.height <= 0) return null;
  const minX = bounds.left + padding, maxX = bounds.right - padding - card.width;
  const minY = bounds.top + padding, maxY = bounds.bottom - padding - card.height;
  if (maxX < minX || maxY < minY) return null;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  const x = clamp(anchor.left + (anchor.width - card.width) / 2, minX, maxX);
  const y = clamp(anchor.top + (anchor.height - card.height) / 2, minY, maxY);
  const candidates: Placement[] = [
    { side: "right", x: anchor.right + gap, y },
    { side: "left", x: anchor.left - gap - card.width, y },
    { side: "bottom", x, y: anchor.bottom + gap },
    { side: "top", x, y: anchor.top - gap - card.height },
  ];
  const fits = (p: Placement) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
  const visible = occupied.filter(r => r.width > 0 && r.height > 0 &&
    r.left < bounds.right && r.right > bounds.left && r.top < bounds.bottom && r.bottom > bounds.top);
  const overlap = (p: Placement) => visible.reduce((total, r) => total +
    Math.max(0, Math.min(p.x + card.width, r.right) - Math.max(p.x, r.left)) *
    Math.max(0, Math.min(p.y + card.height, r.bottom) - Math.max(p.y, r.top)), 0);
  const first = candidates.find(fits);
  if (!first || overlap(first) === 0) return first ?? null;
  // Prefer empty inventory space. When every available position has neighbours,
  // minimise obstruction and always leave the selected slot entirely visible.
  const xs = new Set([x, minX, maxX, ...candidates.map(p => p.x), ...visible.flatMap(r => [r.left - card.width - gap, r.right + gap])]);
  const ys = new Set([y, minY, maxY, ...candidates.map(p => p.y), ...visible.flatMap(r => [r.top - card.height - gap, r.bottom + gap])]);
  let best = first, covered = overlap(first), distance = Infinity;
  for (const cx of xs) for (const cy of ys) {
    const side = cx >= anchor.right + gap ? "right" :
      cx + card.width <= anchor.left - gap ? "left" :
      cy >= anchor.bottom + gap ? "bottom" :
      cy + card.height <= anchor.top - gap ? "top" : null;
    if (!side) continue;
    const p: Placement = { side, x: cx, y: cy };
    if (!fits(p)) continue;
    const area = overlap(p);
    const dx = Math.max(anchor.left - cx - card.width, cx - anchor.right, 0);
    const dy = Math.max(anchor.top - cy - card.height, cy - anchor.bottom, 0);
    const near = dx * dx + dy * dy + 0.01 * Math.hypot(cx - x, cy - y);
    if (area < covered || (area === covered && near < distance)) {
      best = p;
      covered = area;
      distance = near;
    }
  }
  return best;
}
