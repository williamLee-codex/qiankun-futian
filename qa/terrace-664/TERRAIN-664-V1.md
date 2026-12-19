# 664 terrain v1

The user authorized a fresh immutable map after the original slot map could
not be recovered. This preserves the exact approved per-layer counts, including
the original first four counts, not historical tile positions. It does not use
the random preview map or the isolated fixture's uniform rows.

Layers 1–12 contain zero-based row-major slots and coordinates. The frontend's
existing landscape dimensions use ceil(sqrt(3 × count)), capped by count.
All first-row cells contact existing north water; four-neighbor reachability
is verified. Mobile transposes presentation, not authoritative coordinates.
A weighted interleave disperses each material over the layer and offsets
adjacent rows. The result is static; no gameplay random draw generates terrain.

Raw UTF-8 LF file SHA-256: see the sibling .sha256. The optional semantic seal
hashes the ordered "layer:slot:kind:row:col:waterEdge" tuples, waterEdge 1 or 0,
joined by LF without final LF. Verify with node qa/terrace-664/terrain-664-v1.verify.mjs.
This only adds versioned source and verification. No runtime wiring or live writes.
