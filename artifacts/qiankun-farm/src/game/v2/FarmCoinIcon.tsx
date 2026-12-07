/** Gold coin glyph drawn inline so a price never depends on a font or an asset. */
export function FarmCoinIcon({ size = "1em" }: { size?: number | string }) {
  return (
    <svg
      className="farm-v2-coin-icon"
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      style={{ display: "inline-block", verticalAlign: "-0.16em" }}
    >
      <circle cx="12" cy="12" r="10.4" fill="#f2c33f" stroke="#8a5f12" strokeWidth="1.4" />
      <circle cx="12" cy="12" r="7.4" fill="#f8dc74" stroke="#a97a1d" strokeWidth="1" />
      <rect x="9.8" y="8.8" width="4.4" height="6.4" rx="1" fill="#8a5f12" />
    </svg>
  );
}
